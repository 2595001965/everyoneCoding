import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

declare global {
  interface Window { baseline?: { probe(): Promise<unknown> } }
}

function App() {
  const [count, setCount] = useState(0);
  const [result, setResult] = useState('尚未核验');
  const [busy, setBusy] = useState(false);
  async function probe() {
    setBusy(true);
    try { setResult(JSON.stringify(await window.baseline?.probe(), null, 2)); }
    catch (error) { setResult('核验失败：' + String(error)); }
    finally { setBusy(false); }
  }
  return <main>
    <p className="eyebrow">EVERYONECODE / T000</p>
    <h1>工程基线最小窗口</h1>
    <p>React 界面 · 隔离渲染器 · 受控后台探测</p>
    <div className="targets"><span>Web：编译原型</span><span>Android：待 SDK / 设备验证</span><span>iOS：待远程 macOS / Xcode 验证</span></div>
    <section>
      <h2>本地交互与后台</h2>
      <button onClick={() => setCount(count + 1)}>本地计数：{count}</button>
      <button onClick={probe} disabled={!window.baseline || busy}>{busy ? '核验中…' : '核验后台'}</button>
      <pre aria-label="核验结果">{result}</pre>
    </section>
    <p className="footnote">T000 兼容性原型。三端产品能力尚未实现，首发仍须三端共同验收。</p>
  </main>;
}

createRoot(document.getElementById('root')!).render(<App />);
