export class ApiError extends Error {}
export class HttpTransport {
  constructor(endpoint, credential, fetcher = globalThis.fetch.bind(globalThis)) {
    let url;
    try { url = new URL(endpoint); } catch { throw new ApiError('INVALID_ENDPOINT'); }
    const loopback = ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new ApiError('INVALID_ENDPOINT');
    }
    this.endpoint = url.origin;
    this.credential = credential;
    this.fetcher = fetcher;
  }
  async request(route, value, signal = AbortSignal.timeout(20000)) {
    const headers = {Authorization:`Bearer ${this.credential}`};
    if (value !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await this.fetcher(this.endpoint + '/api/v1/' + route, {
        method:value === undefined ? 'GET' : 'POST', headers,
        body:value === undefined ? undefined : JSON.stringify(value),
        credentials:'omit', redirect:'error', cache:'no-store', signal,
      });
    } catch { throw new ApiError('CONNECTION_FAILED'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new ApiError(data.error || 'CONNECTION_FAILED');
    return data;
  }
}
