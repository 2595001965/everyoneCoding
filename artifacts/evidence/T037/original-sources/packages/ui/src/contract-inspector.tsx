import { useEffect, useRef, useState } from 'react';
import { contractExamples, inspectionSchema, toContractError, type Command, type ContractError } from '@everyonecode/contracts';
import { createInspectionCommand, readInspectionResult } from '@everyonecode/domain';
import { ErrorNotice } from './error-notice.js';

export function ContractInspector({ load }: { load: (command: Command, signal: AbortSignal) => Promise<unknown> }) {
  const [source, setSource] = useState(contractExamples[0]!.json);
  const [state, setState] = useState<'idle' | 'running' | 'passed' | 'failed' | 'cancelled'>('idle');
  const [output, setOutput] = useState(''); const [error, setError] = useState<ContractError>();
  const active = useRef<AbortController | null>(null);
  function reset() { active.current?.abort(); active.current = null; setState('idle'); setOutput(''); setError(undefined); }
  async function inspect() {
    reset(); const controller = new AbortController(); active.current = controller; setState('running');
    try {
      const command = createInspectionCommand(source);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]);
      const result = readInspectionResult(await Promise.race([load(command, signal), new Promise<never>((_accept, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      })]), command);
      if (controller.signal.aborted || active.current !== controller) return;
      if (!result.ok) { setError(result.error); setState('failed'); return; }
      const inspection = inspectionSchema.parse(result.value);
      if (!inspection.valid || !inspection.normalizedJson) throw new Error('Invalid inspection result');
      setOutput(inspection.normalizedJson); setState('passed');
    } catch (cause) {
      if (controller.signal.aborted || active.current !== controller) return;
      setError(toContractError(cause)); setState('failed');
    } finally { if (active.current === controller) active.current = null; }
  }
  useEffect(() => () => active.current?.abort(), []);
  return <section className="panel" aria-label="契约检查器">
    <div className="panel-top"><div><p className="eyebrow">公共协议 · v1.0</p><h2>契约检查器</h2></div>
      <button onClick={() => void inspect()} disabled={state === 'running'}>{state === 'running' ? '正在校验…' : '校验 JSON'}</button></div>
    <p className="muted">粘贴 JSON，检查字段、版本与对象引用。示例仅演示协议结构；校验不会创建项目或执行代码。</p>
    <div className="contract-examples">{contractExamples.map(example => <button className="secondary" key={example.label} onClick={() => { reset(); setSource(example.json); }}>{example.label}</button>)}</div>
    <label className="contract-label" htmlFor="contract-json">协议 JSON</label>
    <textarea id="contract-json" spellCheck={false} value={source} onChange={event => { reset(); setSource(event.target.value); }} />
    {state === 'running' && <p role="status">正在检查字段与版本… <button className="secondary" onClick={() => { active.current?.abort(); active.current = null; setState('cancelled'); }}>取消校验</button></p>}
    {state === 'cancelled' && <p role="status">校验已取消，可以重新校验。</p>}
    {state === 'passed' && <><p role="status" className="passed">契约有效，序列化结果保留了缺失字段。</p><details><summary>查看校验后的 JSON</summary><pre className="contract-output">{output}</pre></details></>}
    {error && <ErrorNotice next="修正上述字段或载入示例，然后重新校验。服务连接失败时，请确认服务已启动。"><p>{error.code}：{error.message}</p>{error.issues?.map((issue, i) => <p key={i}><code>{issue.path}</code> — {issue.message}</p>)}</ErrorNotice>}
  </section>;
}
