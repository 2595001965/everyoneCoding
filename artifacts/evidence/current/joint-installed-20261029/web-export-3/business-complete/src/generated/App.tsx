import { useEffect, useState } from 'react';
import { RuntimeProvider } from '../runtime';
import { model } from './model';
import N_cffb40ae_c4d9_4098_9042_0c0ed0ba6235 from './nodes/N_cffb40ae_c4d9_4098_9042_0c0ed0ba6235';
import N_178eb8b7_9f81_498f_9117_82d8f1333562 from './nodes/N_178eb8b7_9f81_498f_9117_82d8f1333562';
export function App() {
  const readRoute = () => { try { return decodeURI(window.location.hash.slice(1)) || "/"; } catch { return "__invalid_route__"; } };
  const [route, setRoute] = useState(readRoute);
  useEffect(() => { const changed = () => setRoute(readRoute()); window.addEventListener('hashchange', changed); return () => window.removeEventListener('hashchange', changed); }, []);
  return <RuntimeProvider initial={model.initial} routes={model.routes} api={model.api}><nav aria-label="页面导航"><a href={"#/"}>{"事项列表"}</a> <a href={"#/detail"}>{"详情页"}</a></nav>
{route === "/" && <N_cffb40ae_c4d9_4098_9042_0c0ed0ba6235 />}
{route === "/detail" && <N_178eb8b7_9f81_498f_9117_82d8f1333562 />}
{!["/","/detail"].includes(route) && <p role="alert">页面不存在，请通过导航返回</p>}
</RuntimeProvider>;
}
