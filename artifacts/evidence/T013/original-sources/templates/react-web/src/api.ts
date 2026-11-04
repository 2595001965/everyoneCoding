export type Endpoint = { id: string; name: string; method: string; path: string; resultStateId?: string; bodyStateId?: string; onLoad?: boolean };
export class ApiError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export async function requestJson(baseUrl: string, endpoint: Endpoint, body: unknown, signal: AbortSignal): Promise<unknown> {
  const url = new URL(endpoint.path.replace(/^\//, ''), baseUrl.endsWith('/') ? baseUrl : baseUrl + '/');
  const response = await fetch(url, { method: endpoint.method, signal, headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) throw new ApiError(response.status, `${response.status} ${response.statusText}`);
  if (response.status === 204) return null;
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) throw new ApiError(response.status, '接口未返回 JSON，请核对服务契约');
  return response.json();
}
