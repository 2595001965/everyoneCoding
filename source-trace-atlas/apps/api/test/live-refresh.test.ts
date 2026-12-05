import assert from 'node:assert/strict';
import test from 'node:test';
import { liveRefresh } from '../src/live-refresh.js';

function clock() {
  let time = 0, opened = 0, stopped = 0;
  const subscriptions: { directory: string; changed: () => void; fail: () => void }[] = [];
  return { now: () => time, tick: (ms: number) => { time += ms; },
    subscribe(directory: string, changed: () => void, fail: () => void) {
      subscriptions.push({ directory, changed, fail }); opened++;
      return () => { stopped++; };
    }, subscriptions, active: () => opened - stopped,
  };
}

test('空闲轮询不读文件，漏报时按期重新核验内容；变更与并发只触发一轮', async t => {
  const timer = clock(); let scans = 0, content = '甲';
  const cache = liveRefresh(async observe => { scans++; observe('root'); return { content }; }, timer);
  t.after(cache.close);
  const first = await cache.get();
  for (let i = 0; i < 9; i++) { timer.tick(1500); assert.equal(await cache.get(), first); }
  assert.equal(scans, 1);
  content = '乙'; // 没发通知，模拟网络盘丢事件。
  timer.tick(1500);
  assert.equal((await cache.get()).content, '乙'); assert.equal(scans, 2);
  for (let i = 0; i < 20; i++) timer.subscriptions.at(-1)!.changed();
  const a = cache.get(); assert.equal(cache.get(), a); await a;
  assert.equal(scans, 3); assert.equal(timer.active(), 1);
  timer.subscriptions[0]!.changed(); await cache.get(); assert.equal(scans, 3);
  cache.close(); cache.close(); assert.equal(timer.active(), 0);
  await assert.rejects(cache.get(), /已关闭/);
});

test('扫描期间的第二次编辑不能被清除，失败不能伪装成缓存命中', async t => {
  const timer = clock(); let scans = 0, invalid = false;
  const cache = liveRefresh(async observe => {
    scans++; observe('root');
    if (scans === 1) timer.subscriptions.at(-1)!.changed();
    if (invalid) throw new Error('解析失败');
    return { scans };
  }, timer); t.after(cache.close);
  await cache.get(); await cache.get(); assert.equal(scans, 2);
  timer.subscriptions.at(-1)!.changed(); invalid = true;
  await assert.rejects(cache.get(), /解析失败/); assert.equal(timer.active(), 0);
  invalid = false; assert.equal((await cache.get()).scans, 4);
  assert.equal((await cache.get()).scans, 4);
});

test('部分目录监听失败时全部撤销；冷却期间每轮读内容，之后才能重新启用缓存', async t => {
  const timer = clock(); let scans = 0, fail = true;
  const cache = liveRefresh(async observe => { scans++; observe('root'); observe('src'); return { scans }; }, {
    now: timer.now, subscribe(directory, changed, unavailable) {
      if (fail && directory === 'src') throw new Error('监听配额不足');
      return timer.subscribe(directory, changed, unavailable);
    },
  }); t.after(cache.close);
  await cache.get(); assert.equal(timer.active(), 0);
  fail = false; await cache.get(); await cache.get(); assert.equal(scans, 3);
  timer.tick(60_000); await cache.get(); await cache.get(); assert.equal(scans, 4);
  assert.equal(timer.active(), 2);
  timer.subscriptions.at(-1)!.fail(); assert.equal(timer.active(), 0);
  await cache.get(); await cache.get(); assert.equal(scans, 6);
});

test('超过目录句柄预算不留下部分覆盖，关闭期间也不会补挂观察者', async () => {
  const timer = clock(); let calls = 0;
  const deferred = Promise.withResolvers<void>();
  const cache = liveRefresh(async observe => {
    calls++;
    for (let n = 0; n < 130; n++) observe(`d${n}`);
    await deferred.promise;
    observe('late');
    return { ok: true };
  }, timer);
  const first = cache.get(); await Promise.resolve();
  assert.equal(timer.subscriptions.length, 128); assert.equal(timer.active(), 0);
  deferred.resolve(); await first; await cache.get(); assert.equal(calls, 2);
  timer.tick(60_000); const next = cache.get(); cache.close(); await next;
  assert.equal(timer.active(), 0);
});
