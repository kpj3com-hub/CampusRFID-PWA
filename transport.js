export class ApiError extends Error {}
export class HttpTransport {
  #lifetime = new AbortController();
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
  close() {
    this.#lifetime.abort();
  }

  async request(route, value, signal) {
    const controller = new AbortController();
    const lifetime = this.#lifetime.signal;
    const cancel = () => controller.abort();
    const timeout = setTimeout(cancel,route === 'status' ? 12000 : 20000);
    const headers = {Authorization:`Bearer ${this.credential}`};
    if (value !== undefined) headers['Content-Type'] = 'application/json';
    try {
      if (lifetime.aborted || signal?.aborted) throw new ApiError('CONNECTION_FAILED');
      lifetime.addEventListener('abort',cancel,{once:true});
      signal?.addEventListener('abort',cancel,{once:true});
      const response = await this.fetcher(this.endpoint + '/api/v1/' + route, {
        method:value === undefined ? 'GET' : 'POST', headers,
        body:value === undefined ? undefined : JSON.stringify(value),
        credentials:'omit', redirect:'error', cache:'no-store', signal:controller.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new ApiError(data.error || 'CONNECTION_FAILED');
      return data;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError('CONNECTION_FAILED');
    } finally {
      clearTimeout(timeout);
      lifetime.removeEventListener('abort',cancel);
      signal?.removeEventListener('abort',cancel);
    }
  }
}
