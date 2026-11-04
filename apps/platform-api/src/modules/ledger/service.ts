import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { catalogStateSchema, entitySchemas, ledgerAdjustmentSchema, ledgerCurrencySchema, ledgerReceiptSchema, ledgerReserveSchema, ledgerResolveSchema, ledgerViewSchema, priceVersionSchema, stableIdSchema, text, type UsageRecord } from '@everyonecode/contracts';
import { calculateQuote } from '@everyonecode/pricing';
import { quoteSchema } from '@everyonecode/pricing/protocol';
import { AccountError, AccountService, type Principal } from '../../accounts/service.js';
import { catalogReady } from '../catalog/migration.js';
import { ledgerReady } from './migration.js';
export class LedgerConflict extends Error {}
const units = (s: string): bigint => { const [a, b = ''] = s.split('.'); return BigInt(a! + b.padEnd(12, '0')); };
const amount = (v: bigint): string => { const negative = v < 0n; if (negative) v = -v; const tail = String(v % 1000000000000n).padStart(12, '0').replace(/0+$/, ''); return (negative ? '-' : '') + String(v / 1000000000000n) + (tail ? '.' + tail : ''); };
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export class LedgerService {
  constructor(readonly pool: Pool) {}
  private async transaction<T>(run: (c: PoolClient) => Promise<T>, existing?: PoolClient): Promise<T> {
    // Gateway admission and the monetary reservation share a single transaction.
    // The caller owns rollback/commit; never acquire another slot while holding locks.
    if (existing) { if (!await ledgerReady(existing)) throw new AccountError('UNAVAILABLE'); return run(existing); }
    const c = await this.pool.connect();
    try { await c.query('BEGIN'); if (!await ledgerReady(c)) throw new AccountError('UNAVAILABLE'); const result = await run(c); await c.query('COMMIT'); return result; }
    catch (error) { await c.query('ROLLBACK'); if ((error as { code?: string }).code === '23505') throw new LedgerConflict('上游请求或幂等标识已存在；读取原记录核对，禁止重复扣款。'); throw error; } finally { c.release(); }
  }
  private async actor(c: PoolClient, principal: Principal, operator = false) {
    const r = (await c.query('SELECT role,status FROM platform_users WHERE id=$1 FOR SHARE', [principal.account.userId])).rows[0];
    if (r?.status !== 'active' || operator && r.role !== 'operator') throw new AccountError('FORBIDDEN'); return r.role as string;
  }
  private async wallet(c: PoolClient, userId: string, currency: string, create = false) {
    const user = (await c.query('SELECT status FROM platform_users WHERE id=$1 FOR SHARE', [userId])).rows[0];
    if (user?.status !== 'active') throw new AccountError('FORBIDDEN');
    if (create) await c.query('INSERT INTO platform_wallets(user_id,currency) VALUES($1,$2) ON CONFLICT DO NOTHING', [userId, currency]);
    const w = (await c.query('SELECT * FROM platform_wallets WHERE user_id=$1 AND currency=$2 FOR UPDATE', [userId, currency])).rows[0];
    if (!w) throw new LedgerConflict('该币种余额未知；需先经运营核验入账，不能按零余额发起调用。');
    const sums = (await c.query('SELECT coalesce(sum(balance_delta),0)::text AS balance,coalesce(sum(reserved_delta),0)::text AS reserved FROM platform_ledger_entries WHERE user_id=$1 AND currency=$2', [userId,currency])).rows[0];
    const held = (await c.query("SELECT coalesce(sum(maximum),0)::text AS value FROM platform_ledger_attempts WHERE user_id=$1 AND currency=$2 AND state IN ('reserved','reconciling')", [userId,currency])).rows[0];
    if (units(w.balance) !== units(sums.balance) || units(w.reserved) !== units(sums.reserved) || units(w.reserved) !== units(held.value)) throw new LedgerConflict('余额投影与账本不一致；暂停写入，保存数据库并调查。'); return w;
  }
  private async entry(c: PoolClient, userId: string, currency: string, kind: string, balance: bigint, reserved: bigint, requestId: string, evidence: string, attempt?: { id: string; logical_id: string }, actorId?: string) {
    const id = randomUUID();
    await c.query('UPDATE platform_wallets SET balance=balance+$3::numeric,reserved=reserved+$4::numeric WHERE user_id=$1 AND currency=$2', [userId, currency, amount(balance), amount(reserved)]);
    await c.query('INSERT INTO platform_ledger_entries(id,user_id,currency,kind,balance_delta,reserved_delta,attempt_id,logical_id,actor_id,evidence,request_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [id, userId, currency, kind, amount(balance), amount(reserved), attempt?.id ?? null, attempt?.logical_id ?? null, actorId ?? null, evidence, requestId]);
    return id;
  }
  async adjust(input: unknown, principal: Principal, requestId: string) {
    const r = ledgerAdjustmentSchema.parse(input); stableIdSchema.parse(requestId);
    if (units(r.amount) === 0n) throw new LedgerConflict('入账或调整金额必须大于零。');
    return this.transaction(async c => {
      await this.actor(c, principal, true);
      // Serialize a logical adjustment before taking the wallet row lock. Once
      // the first request commits, duplicate callers only read its immutable
      // result instead of each locking and reconciling the wallet again.
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [r.userId, r.idempotencyKey]);
      const previous = (await c.query('SELECT * FROM platform_ledger_commands WHERE user_id=$1 AND key=$2', [r.userId, r.idempotencyKey])).rows[0];
      if (previous) { if (!equal(ledgerAdjustmentSchema.parse(previous.input), r)) throw new LedgerConflict('幂等键内容冲突；保留原记录，使用原金额核对。'); return { schemaVersion: 1 as const, entryId: previous.entry_id as string, replayed: true }; }
      const w = await this.wallet(c, r.userId, r.currency, true);
      const delta = units(r.amount) * (r.action === 'adjust-debit' ? -1n : 1n);
      if (units(w.balance) + delta < units(w.reserved)) throw new LedgerConflict('可用余额不足；不可扣减其他请求的预占。');
      const id = await this.entry(c, r.userId, r.currency, r.action, delta, 0n, requestId, r.evidence, undefined, principal.account.userId);
      await c.query('INSERT INTO platform_ledger_commands VALUES($1,$2,$3,$4)', [r.userId, r.idempotencyKey, r, id]);
      await new AccountService(this.pool).audit('ledger.' + r.action, 'allowed', 'OK', requestId, principal, c);
      return { schemaVersion: 1 as const, entryId: id, replayed: false };
    });
  }
  // Only trusted server-side gateway code may reserve/submit usage. No public HTTP accepts usage or charge amounts.
  async reserve(input: unknown, requestId: string, existing?: PoolClient) {
    const r = ledgerReserveSchema.parse(input); stableIdSchema.parse(requestId);
    if (!units(r.maximum) || !units(r.budgetLimit)) throw new LedgerConflict('预占需正数上限和预算。');
    return this.transaction(async c => {
      const w = await this.wallet(c, r.userId, r.currency);
      const previous = (await c.query('SELECT * FROM platform_ledger_attempts WHERE id=$1', [r.attemptId])).rows[0];
      if (previous) { if (!equal(ledgerReserveSchema.parse(previous.input), r)) throw new LedgerConflict('调用标识内容冲突。'); return { attemptId: previous.id as string, status: previous.state as string, replayed: true }; }
      if (Date.parse(r.startedAt) > Date.now() + 1000 || Date.now() - Date.parse(r.startedAt) > 300000) throw new LedgerConflict('新预占必须使用当前调用开始时间。');
      if (!await catalogReady(c)) throw new AccountError('UNAVAILABLE');
      // Share the caller's transaction and connection; never wait on a second pool slot while holding a wallet lock.
      const state = (await c.query('SELECT directory FROM platform_catalog_state WHERE singleton=true FOR SHARE')).rows[0].directory;
      const directory = catalogStateSchema.parse(state);
      if (!directory.models.some(m => m.enabled && equal(m.model, r.model) && directory.providers.some(p => p.id === m.model.providerId && p.enabled))) throw new LedgerConflict('模型配置已失效；重新解析当前模型。');
      const rows = (await c.query('SELECT payload FROM platform_catalog_prices WHERE model_key=$1 ORDER BY version DESC', [JSON.stringify([r.model.providerId,r.model.modelId])])).rows;
      const price = rows.map(row => priceVersionSchema.parse(row.payload)).filter(p => Date.parse(p.effectiveFrom) <= Date.parse(r.startedAt)).sort((a,b) => Date.parse(b.effectiveFrom)-Date.parse(a.effectiveFrom) || b.version-a.version)[0];
      if (!price || price.rules.currency !== r.currency) throw new LedgerConflict('调用缺少已生效的同币种权威价格，拒绝预占。');
      await c.query('INSERT INTO platform_ledger_budgets VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [r.userId, r.currency, r.budgetId, r.budgetLimit]);
      const budget = (await c.query('SELECT cap FROM platform_ledger_budgets WHERE user_id=$1 AND currency=$2 AND id=$3', [r.userId, r.currency, r.budgetId])).rows[0];
      if (units(budget.cap) !== units(r.budgetLimit)) throw new LedgerConflict('任务预算已固定，不能由另一次调用更改。');
      const spent = (await c.query("SELECT coalesce(sum(CASE WHEN state='settled' THEN charged WHEN state='released' THEN 0 ELSE maximum END),0)::text AS total FROM platform_ledger_attempts WHERE user_id=$1 AND currency=$2 AND budget_id=$3", [r.userId, r.currency, r.budgetId])).rows[0].total;
      if (units(spent) + units(r.maximum) > units(budget.cap) || units(w.balance) - units(w.reserved) < units(r.maximum)) throw new LedgerConflict('可用余额或任务预算不足；请求未执行。');
      await c.query("INSERT INTO platform_ledger_attempts(id,user_id,currency,logical_id,budget_id,maximum,input,price,state,provider_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'reserved',$9)", [r.attemptId, r.userId, r.currency, r.logicalRequestId, r.budgetId, r.maximum, r, price, r.model.providerId]);
      await this.entry(c, r.userId, r.currency, 'reserve', 0n, units(r.maximum), requestId, '调用前余额与任务预算预占', { id: r.attemptId, logical_id: r.logicalRequestId });
      return { attemptId: r.attemptId, status: 'reserved', replayed: false };
    }, existing);
  }
  private async attempt(c: PoolClient, id: string) {
    stableIdSchema.parse(id);
    // Lock order: account -> wallet -> attempt, shared by all writers.
    const ref = (await c.query('SELECT user_id,currency FROM platform_ledger_attempts WHERE id=$1', [id])).rows[0];
    if (!ref) throw new LedgerConflict('调用记录不存在；核对调用标识。');
    const wallet = await this.wallet(c, ref.user_id, ref.currency);
    const attempt = (await c.query('SELECT * FROM platform_ledger_attempts WHERE id=$1 FOR UPDATE', [id])).rows[0];
    return { wallet, attempt };
  }
  async markUnknown(id: string, requestId: string, reason: string) {
    stableIdSchema.parse(requestId); text(3, 500).parse(reason);
    return this.transaction(async c => { const { attempt: a } = await this.attempt(c, id);
      if (a.state === 'settled' || a.state === 'released' || a.state === 'reconciling') return { status: a.state as string };
      await c.query("UPDATE platform_ledger_attempts SET state='reconciling' WHERE id=$1", [id]);
      await this.entry(c, a.user_id, a.currency, 'unknown', 0n, 0n, requestId, reason, a); return { status: 'reconciling' };
    });
  }
  async release(input: unknown, principal: Principal, requestId: string) {
    const r = ledgerResolveSchema.parse(input); stableIdSchema.parse(requestId);
    return this.transaction(async c => {
      await this.actor(c, principal, true); const { attempt: a } = await this.attempt(c, r.attemptId);
      if (a.state === 'released') return { status: 'released', replayed: true };
      if (a.state === 'settled' || (await c.query('SELECT 1 FROM platform_ledger_receipts WHERE attempt_id=$1', [a.id])).rowCount) throw new LedgerConflict('已有费用凭证，不可释放；先补足余额并对账结算。');
      await this.entry(c, a.user_id, a.currency, 'release', 0n, -units(a.maximum), requestId, r.evidence, a, principal.account.userId);
      await c.query("UPDATE platform_ledger_attempts SET state='released' WHERE id=$1", [a.id]);
      await new AccountService(this.pool).audit('ledger.release-no-cost', 'allowed', 'OK', requestId, principal, c);
      return { status: 'released', replayed: false };
    });
  }
  async settle(input: UsageRecord, requestId: string) {
    const usage = entitySchemas.usage.parse(input); stableIdSchema.parse(requestId);
    // Full validated payload is frozen; callback replays must match it, not only an event ID.
    const hash = createHash('sha256').update(JSON.stringify(usage)).digest('hex');
    return this.transaction(async c => {
      const { attempt: a, wallet: w } = await this.attempt(c, usage.attemptId), reserve = ledgerReserveSchema.parse(a.input);
      if (!equal(reserve.model, usage.model) || reserve.logicalRequestId !== usage.logicalRequestId || reserve.startedAt !== usage.timestamp || !usage.upstreamRequestId || usage.usageInfo?.state !== 'completed') throw new LedgerConflict('用量身份、开始时间、上游请求或终态不匹配；保留预占待核对。');
      const old = (await c.query('SELECT * FROM platform_ledger_receipts WHERE attempt_id=$1', [a.id])).rows[0];
      if (old && old.usage_hash !== hash) throw new LedgerConflict('同一调用出现不同用量；原凭证不可改写。');
      if (a.state === 'released') throw new LedgerConflict('调用已按无费用释放，迟到费用需人工调查与调整。');
      if (a.state === 'settled') return { status: 'settled', charged: amount(units(a.charged)), replayed: true };
      if (a.upstream_id && a.upstream_id !== usage.upstreamRequestId) throw new LedgerConflict('上游请求标识变化；需独立调用身份，不能覆盖原调用。');
      await c.query('UPDATE platform_ledger_attempts SET upstream_id=$2 WHERE id=$1', [a.id, usage.upstreamRequestId]);
      const observed = (await c.query('INSERT INTO platform_ledger_observations(attempt_id,usage_hash,usage) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [a.id,hash,usage])).rowCount;
      const quote = old?.quote ?? calculateQuote(usage, { kind: 'server', price: a.price, capturedAt: reserve.startedAt, evidence: a.price.source }, hash);
      if (quote.total.status !== 'calculated' || quote.total.currency !== a.currency) {
        await c.query("UPDATE platform_ledger_attempts SET state='reconciling' WHERE id=$1", [a.id]);
        if (observed) await this.entry(c, a.user_id, a.currency, 'unknown', 0n, 0n, requestId, '上游用量或价格不完整，保留预占；补齐可信用量后对账', a);
        return { status: 'reconciling', reason: '费用未知，未扣款' };
      }
      if (!old) {
        await c.query('INSERT INTO platform_ledger_receipts VALUES($1,$2,$3,$4)', [a.id, usage, quote, hash]);
        await this.entry(c, a.user_id, a.currency, 'receipt', 0n, 0n, requestId, '已持久保存可信用量、固定价格和精确费用凭证', a);
      }
      const charge = units(quote.total.amount);
      const spent = (await c.query("SELECT coalesce(sum(CASE WHEN state='settled' THEN charged WHEN state='released' THEN 0 ELSE maximum END),0)::text AS total FROM platform_ledger_attempts WHERE user_id=$1 AND currency=$2 AND budget_id=$3 AND id<>$4", [a.user_id, a.currency, a.budget_id, a.id])).rows[0].total;
      const cap = (await c.query('SELECT cap FROM platform_ledger_budgets WHERE user_id=$1 AND currency=$2 AND id=$3', [a.user_id, a.currency, a.budget_id])).rows[0].cap;
      if (charge > units(a.maximum) || charge + units(spent) > units(cap) || units(w.balance) - (units(w.reserved) - units(a.maximum)) < charge) {
        await c.query("UPDATE platform_ledger_attempts SET state='reconciling' WHERE id=$1", [a.id]);
        if (observed) await this.entry(c, a.user_id, a.currency, 'pending', 0n, 0n, requestId, '实际费用超过预占/预算或可用余额；凭证已保存，需人工调整', a);
        return { status: 'reconciling', reason: '费用已知但未扣款，需人工对账' };
      }
      await this.entry(c, a.user_id, a.currency, 'settle', -charge, -units(a.maximum), requestId, '按不可变价格与可信用量结算并释放余款', a);
      await c.query("UPDATE platform_ledger_attempts SET state='settled',charged=$2 WHERE id=$1", [a.id, amount(charge)]);
      return { status: 'settled', charged: amount(charge), replayed: !!old };
    });
  }
  async read(userId: string, currency: string, principal: Principal, beforeEntry?: number, beforeAttempt?: number, provided?: PoolClient) {
    stableIdSchema.parse(userId); ledgerCurrencySchema.parse(currency);
    if (userId !== principal.account.userId && principal.account.role !== 'operator') throw new AccountError('FORBIDDEN');
    const c = provided ?? await this.pool.connect();
    try {
      if(!provided) await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); if (!await ledgerReady(c)) throw new AccountError('UNAVAILABLE');
      const role = (await c.query('SELECT role,status FROM platform_users WHERE id=$1', [principal.account.userId])).rows[0];
      if (role?.status !== 'active' || userId !== principal.account.userId && role.role !== 'operator') throw new AccountError('FORBIDDEN');
      const w = (await c.query('SELECT * FROM platform_wallets WHERE user_id=$1 AND currency=$2', [userId, currency])).rows[0];
      const totals = (await c.query('SELECT coalesce(sum(balance_delta),0)::text AS balance,coalesce(sum(reserved_delta),0)::text AS reserved FROM platform_ledger_entries WHERE user_id=$1 AND currency=$2', [userId, currency])).rows[0];
      const pending = (await c.query("SELECT coalesce(sum(maximum),0)::text AS held FROM platform_ledger_attempts WHERE user_id=$1 AND currency=$2 AND state IN ('reserved','reconciling')", [userId, currency])).rows[0];
      const entries = (await c.query('SELECT * FROM platform_ledger_entries WHERE user_id=$1 AND currency=$2 AND ($3::bigint IS NULL OR sequence<$3) ORDER BY sequence DESC LIMIT 101', [userId, currency, beforeEntry ?? null])).rows;
      const attempts = (await c.query('SELECT a.*,e.sequence FROM platform_ledger_attempts a JOIN platform_ledger_entries e ON e.attempt_id=a.id AND e.kind=\'reserve\' WHERE a.user_id=$1 AND a.currency=$2 AND ($3::bigint IS NULL OR e.sequence<$3) ORDER BY e.sequence DESC LIMIT 101', [userId, currency, beforeAttempt ?? null])).rows;
      const consistent = w && units(w.balance) === units(totals.balance) && units(w.reserved) === units(totals.reserved) && units(w.reserved) === units(pending.held);
      const result = ledgerViewSchema.parse({ schemaVersion: 1, userId, currency,
        balance: w ? { status: 'actual', total: amount(units(w.balance)), reserved: amount(units(w.reserved)), available: amount(units(w.balance) - units(w.reserved)) } : { status: 'unknown', reason: '该币种尚无经核验的余额账户' },
        reconciliation: { status: !w ? 'unknown' : consistent ? 'consistent' : 'mismatch', detail: !w ? '尚未入账' : consistent ? '全量不可变账本、余额投影和预占一致' : '投影不一致；保存数据库，暂停新调用并调查账本' },
        entries: entries.slice(0,100).map(e => ({ id: e.id, kind: e.kind, balanceDelta: amount(units(e.balance_delta)), reservedDelta: amount(units(e.reserved_delta)), ...(e.attempt_id ? { attemptId: e.attempt_id, logicalRequestId: e.logical_id } : {}), ...(e.actor_id ? { actorId: e.actor_id } : {}), evidence: e.evidence, createdAt: e.created_at.toISOString() })),
        attempts: attempts.slice(0,100).map(a => ({ attemptId: a.id, logicalRequestId: a.logical_id, budgetId: a.budget_id, model: a.input.model, priceId: a.price.id, status: a.state, maximum: amount(units(a.maximum)), charged: a.charged === null ? null : amount(units(a.charged)), upstreamRequestId: a.upstream_id })),
        nextEntry: entries.length > 100 ? Number(entries[99].sequence) : null, nextAttempt: attempts.length > 100 ? Number(attempts[99].sequence) : null });
      if(!provided) await c.query('COMMIT'); return result;
    } catch (error) { if(!provided) await c.query('ROLLBACK'); throw error; } finally { if(!provided)c.release(); }
  }
  async receipt(id: string, principal: Principal) {
    stableIdSchema.parse(id);
    return this.transaction(async c => { const role = await this.actor(c, principal);
      const row = (await c.query('SELECT a.user_id,a.state,a.price,r.usage,r.quote,r.usage_hash FROM platform_ledger_attempts a LEFT JOIN platform_ledger_receipts r ON r.attempt_id=a.id WHERE a.id=$1', [id])).rows[0];
      if (!row || row.user_id !== principal.account.userId && role !== 'operator') throw new AccountError('FORBIDDEN');
      return ledgerReceiptSchema.parse({ schemaVersion: 1, status: row.state, price: row.price, usage: row.usage ?? null, quote: row.quote ? quoteSchema.parse(row.quote) : null, usageHash: row.usage_hash ?? null });
    });
  }
}
