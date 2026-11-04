// The user grants exact backend origins for Fetch/XHR. Project scripts, frames,
// navigation, downloads and product IPC keep the frontend isolation boundary.
export function previewBackendOrigins(values: readonly string[] = []): string[] {
  if (values.length > 4) throw new Error('最多填写四个后端地址');
  return [...new Set(values.map(value => {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || !(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('后端地址须为不含凭据、路径或参数的 HTTPS 来源或本机 HTTP 来源');
    return url.origin;
  }))];
}
export function previewRequestAllowed(frontend: URL, backends: readonly string[], address: string, resourceType: string): boolean {
  try {
    const target = new URL(address);
    if (target.username || target.password) return false;
    if (target.hostname === frontend.hostname && target.port === frontend.port && ['http:', 'ws:'].includes(target.protocol)) return true;
    return resourceType === 'xhr' && backends.includes(target.origin) && ['http:', 'https:'].includes(target.protocol);
  } catch { return false; }
}
