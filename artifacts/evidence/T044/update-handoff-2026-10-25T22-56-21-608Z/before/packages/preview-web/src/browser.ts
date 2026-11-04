// This function is serialized into a Chromium isolated world. It contains no host imports, IPC or filesystem API.
export function installPreview() {
  type Entry = { runtimeId: string; tag: string; label: string; marker?: string; parent?: string; boundary?: string };
  type Action = { id: string; timestamp: string; runtimeId: string; type: 'click' };
  const actions: Action[] = [];
  const owned = window as Window & { __ecPreview?: { snapshot: () => unknown; mode: (value: string) => void; choose: (id: string) => boolean; actions: () => Action[] } };
  if (owned.__ecPreview) return;
  const generation = crypto.randomUUID(); let mode = 'run'; let selected: Element | undefined; let selectedMarker: string | null = null; let next = 0;
  const ids = new WeakMap<Element, string>(); let elements = new Map<string, Element>(); const shields = new Map<Element, HTMLElement>();
  const id = (element: Element) => { let value = ids.get(element); if (!value) { value = generation + ':' + ++next; ids.set(element, value); } return value; };
  const overlay = document.createElement('div'); overlay.setAttribute('data-ec-overlay', 'highlight');
  Object.assign(overlay.style, { position: 'fixed', border: '2px solid #2878fa', background: '#2878fa18', zIndex: '2147483647', pointerEvents: 'none', display: 'none', boxSizing: 'border-box' });
  const attach = () => { if (document.documentElement && !overlay.isConnected) document.documentElement.append(overlay); };
  function highlight(element?: Element) { attach(); if (!element?.isConnected || mode === 'run') { overlay.style.display = 'none'; return; } const box = element.getBoundingClientRect(); Object.assign(overlay.style, { display: 'block', left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' }); }
  function pick(event: Event) { const target = event.composedPath().find(item => item && (item as Element).nodeType === 1 && !(item as Element).hasAttribute('data-ec-overlay')); return target ? target as Element : undefined; }
  function select(element?: Element) { if (element) { selected = element; selectedMarker = element.getAttribute('data-ec-preview'); highlight(element); } }
  function block(event: Event) {
    if (mode === 'run') { overlay.style.display = 'none';
      if (event.type === 'click' && event.isTrusted) { const target = pick(event); if (target) { actions.push({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), runtimeId: id(target), type: 'click' }); if (actions.length > 30) actions.shift(); } }
      return;
    }
    if (event.type === 'click') { const target = event.composedPath()[0]; const frame = [...shields].find(([, shield]) => shield === target)?.[0]; if (mode === 'select') select(frame ?? pick(event)); }
    event.preventDefault(); event.stopImmediatePropagation();
  }
  for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend', 'keydown', 'keyup', 'beforeinput', 'input', 'change', 'submit', 'dragstart']) window.addEventListener(name, block, { capture: true, passive: false });
  window.addEventListener('pointermove', event => { if (mode === 'select') highlight(pick(event)); }, { capture: true });
  function snapshot() {
    const list: Entry[] = []; elements = new Map(); let truncated = false; let visited = 0;
    function visit(root: Element | ShadowRoot, parent?: string) {
      for (const element of root.children) {
        if (++visited > 10000) { truncated = true; return; }
        if (element.hasAttribute('data-ec-overlay') || ['SCRIPT', 'STYLE', 'LINK', 'META', 'HEAD', 'TITLE'].includes(element.tagName)) continue;
        let ancestor = parent; const box = element.getBoundingClientRect();
        if (box.width && box.height) {
          if (list.length === 300) { truncated = true; return; }
          const runtimeId = id(element); const marker = element.getAttribute('data-ec-preview'); elements.set(runtimeId, element);
          list.push({ runtimeId, tag: element.tagName.toLowerCase(), label: (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').slice(0, 200), ...(marker ? { marker } : {}), ...(parent ? { parent } : {}), ...(element.tagName === 'IFRAME' ? { boundary: 'iframe 宿主；内部选择未开放，跨源被隔离策略阻止' } : element.shadowRoot ? { boundary: '开放 Shadow DOM；内部仅已验证标记可映射' } : element.tagName.includes('-') ? { boundary: '自定义宿主可能包含封闭区域；封闭 Shadow DOM 内部不可访问' } : {}) });
          ancestor = runtimeId;
          if (element.tagName === 'IFRAME') {
            let shield = shields.get(element); if (!shield) { shield = document.createElement('div'); shield.setAttribute('data-ec-overlay', 'iframe'); shields.set(element, shield); document.documentElement.append(shield); }
            Object.assign(shield.style, { position: 'fixed', left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px', zIndex: '2147483646', background: 'transparent', display: mode === 'run' ? 'none' : 'block' });
          }
        }
        visit(element, ancestor); if (element.shadowRoot) visit(element.shadowRoot, ancestor);
      }
    }
    if (document.documentElement) visit(document.documentElement);
    for (const [element, shield] of shields) if (!element.isConnected) { shield.remove(); shields.delete(element); }
    if (selected && !selected.isConnected && selectedMarker) { const matches = [...elements.values()].filter(element => element.getAttribute('data-ec-preview')?.split(':')[0] === selectedMarker!.split(':')[0]); if (matches.length === 1) selected = matches[0]; }
    highlight(selected);
    return { generation, mode, route: (location.pathname + location.hash).slice(0, 500) || '/', nodes: list, truncated, ...(selected?.isConnected ? { selected: id(selected) } : {}) };
  }
  owned.__ecPreview = { snapshot, actions: () => actions.slice(), mode: value => { if (!['design', 'select', 'run'].includes(value)) throw new Error('Unknown mode'); mode = value; snapshot(); }, choose: value => { snapshot(); const element = elements.get(value); if (!element) return false; select(element); return true; } };
}
export const browserScript = '(' + installPreview.toString() + ')();';
