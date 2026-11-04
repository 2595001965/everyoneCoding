import { useEffect, useState } from 'react';
const key = 'everyonecode.desktop.authorization';
// Only authorization code/state cross this page; session tokens stay in main.
export function DesktopAuthLanding() {
  const [message, setMessage] = useState('正在返回 EveryoneCode…');
  useEffect(() => {
    try {
      const hash = new URLSearchParams(location.hash.slice(1)); const query = new URLSearchParams(location.search);
      history.replaceState(null, '', location.pathname);
      if (hash.has('authorization')) {
        const authorization = new URL(hash.get('authorization')!); const callback = new URL(hash.get('callback')!); const state = hash.get('state');
        const allowed = ['https://accounts.google.com/o/oauth2/v2/auth', 'https://github.com/login/oauth/authorize', 'https://open.weixin.qq.com/connect/qrconnect'];
        if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state) || !allowed.includes(authorization.origin + authorization.pathname) || authorization.username || authorization.password || authorization.searchParams.get('state') !== state || authorization.searchParams.get('redirect_uri') !== location.origin + '/auth/desktop' || callback.protocol !== 'http:' || callback.hostname !== '127.0.0.1' || !callback.port || callback.username || callback.password || callback.search || callback.hash || !/^\/callback\/[A-Za-z0-9_-]{43}$/.test(callback.pathname)) throw new Error('授权返回地址不合法，请从桌面重新发起');
        sessionStorage.setItem(key, JSON.stringify({ callback: callback.href, state, expires: Date.now() + 600000 }));
        location.replace(authorization.href); return;
      }
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null'); sessionStorage.removeItem(key);
      if (!saved || saved.expires < Date.now() || !query.get('state') || query.get('state') !== saved.state || query.getAll('state').length !== 1 || (!query.get('code') && !query.get('error'))) throw new Error('授权已过期、回调不匹配或找不到发起窗口，请从桌面重新发起');
      // Chromium sends Origin:null on a cross-origin form under no-referrer.
      // The URL was already cleared; disclose only our origin, never code/state.
      document.querySelector('meta[name="referrer"]')?.setAttribute('content', 'origin');
      const form = document.createElement('form'); form.method = 'POST'; form.action = saved.callback;
      for (const name of ['state', 'code', 'error']) if (query.has(name)) { const input = document.createElement('input'); input.type = 'hidden'; input.name = name; input.value = query.get(name)!; form.append(input); }
      document.body.append(form); form.submit(); setMessage('已返回客户端，请查看 EveryoneCode 中的授权结果。');
    } catch (error) { setMessage(error instanceof Error ? error.message : '授权回调异常，请重新发起'); }
  }, []);
  return <main><h1>返回 EveryoneCode</h1><p role="status">{message}</p></main>;
}
