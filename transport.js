export class ApiError extends Error {
  constructor(code,httpStatus) {
    super(code);
    this.httpStatus = httpStatus;
  }
}
// The lock belongs to this origin and reader endpoint. The channel carries
// a handover signal only. Each tab authenticates and reads its own state.
export class ReaderLease {
  constructor(endpoint,onYield) {
    this.key = 'campus-reader:'+endpoint;
    this.locks = globalThis.navigator?.locks;
    this.onYield = onYield;
    if (this.locks && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(this.key);
      this.channel.onmessage = ({data}) => {
        if (data === 'takeover' && this.active) void this.yield();
      };
    }
  }

  get active() { return Boolean(this.release); }

  claim() {
    if (this.closed) return Promise.resolve(false);
    if (this.active) return Promise.resolve(!this.yielding);
    if (this.pending) return this.pending;
    if (Date.now() < (this.resumeAfter ?? 0)) return Promise.resolve(false);
    if (!this.locks) {
      this.release = () => {};
      return Promise.resolve(true);
    }
    this.pending = new Promise(resolve => {
      void this.locks.request(this.key,{ifAvailable:true},async lock => {
        if (!lock || this.closed) { resolve(false); return; }
        await new Promise(release => { this.release = release; resolve(true); });
      }).catch(error => {
        if (!this.closed && ['NotSupportedError','SecurityError'].includes(error.name)) {
          this.locks = undefined;
          this.channel?.close();
          this.channel = undefined;
          this.release = () => {};
          resolve(true);
        } else resolve(false);
      });
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  async takeOver(signal) {
    if (!this.channel) return this.claim();
    this.resumeAfter = 0;
    if (await this.claim()) return true;
    if (this.closed || !this.channel || signal?.aborted) return false;
    return new Promise(resolve => {
      // Queue before signaling so the tab requesting takeover has priority.
      void this.locks.request(this.key,{signal},async () => {
        if (this.closed) { resolve(false); return; }
        await new Promise(release => { this.release = release; resolve(true); });
      }).catch(() => resolve(false));
      this.channel.postMessage('takeover');
    });
  }

  async yield() {
    if (!this.active || this.yielding) return;
    this.yielding = true;
    try { await this.onYield(); }
    finally {
      this.resumeAfter = Date.now()+800;
      const release = this.release;
      this.release = undefined;
      this.yielding = false;
      release();
    }
  }

  close() {
    this.closed = true;
    this.channel?.close();
    void this.yield();
  }
}

export class HttpTransport {
  #lifetime = new AbortController();
  #tail;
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

  request(route,value,signal) {
    const send = () => this.#send(route,value,signal);
    const request = this.#tail ? this.#tail.then(send) : send();
    const tail = request.catch(() => {});
    this.#tail = tail;
    void tail.then(() => { if (this.#tail === tail) this.#tail = undefined; });
    return request;
  }

  idle() { return this.#tail; }

  async #send(route, value, signal) {
    if (this.readerAllowed && !this.readerAllowed()) throw new ApiError('READER_STANDBY');
    const writing = value !== undefined;
    if (writing) {
      const blocked = this.mutationBlock?.();
      if (blocked) throw new ApiError(blocked);
    }
    const controller = new AbortController();
    const lifetime = this.#lifetime.signal;
    const cancel = () => controller.abort();
    const timeout = setTimeout(cancel,route.split('?')[0] === 'status' ? 12000 : 20000);
    const headers = {};
    if (this.credential !== undefined) headers.Authorization = `Bearer ${this.credential}`;
    if (value !== undefined) headers['Content-Type'] = 'application/json';
    if (value !== undefined && this.dataEpoch && /^(?:session|registry|rfid\/capture)\//.test(route)) {
      value = {...value,dataEpoch:this.dataEpoch};
    }
    try {
      if (lifetime.aborted || signal?.aborted) throw new ApiError('CONNECTION_FAILED');
      lifetime.addEventListener('abort',cancel,{once:true});
      signal?.addEventListener('abort',cancel,{once:true});
      const response = await this.fetcher(this.endpoint + '/api/v1/' + route, {
        method:value === undefined ? 'GET' : 'POST', headers,
        body:value === undefined ? undefined : JSON.stringify(value),
        credentials:'omit', redirect:'error', cache:'no-store', signal:controller.signal,
      });
      if (response.status === 431) throw new ApiError('HTTP_431',431);
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        const fallback = {401:'UNAUTHORIZED',403:'PERMISSION_DENIED',404:'NOT_FOUND',
          409:'DEVICE_CONFLICT',503:'STORAGE_UNAVAILABLE',507:'STORAGE_FULL'};
        throw new ApiError(data?.error || fallback[response.status] || 'CONNECTION_FAILED',response.status);
      }
      return await response.json();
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
