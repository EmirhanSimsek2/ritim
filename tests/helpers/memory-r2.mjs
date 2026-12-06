// In-memory stand-in for a Cloudflare R2 bucket binding (put/get+range/head/delete).
// Models the R2 object shape used by the Worker (body, size, httpMetadata, writeHttpMetadata),
// not the Cloudflare runtime. Tracks call counts and enforces byte limits.
export function memoryR2({ maxObjectBytes = Infinity, maxTotalBytes = Infinity } = {}) {
  const store = new Map(); // key -> { bytes: Uint8Array, httpMetadata, uploaded }
  const calls = { put: 0, get: 0, head: 0, delete: 0 };

  async function toBytes(body) {
    if (body == null) return new Uint8Array(0);
    if (typeof body === 'string') return new TextEncoder().encode(body);
    if (body instanceof Uint8Array) return new Uint8Array(body);
    if (body instanceof ArrayBuffer) return new Uint8Array(body.slice(0));
    if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
    return new Uint8Array(await new Response(body).arrayBuffer());
  }
  const totalBytes = () => [...store.values()].reduce((sum, item) => sum + item.bytes.length, 0);

  function meta(key, item) {
    const httpMetadata = { ...item.httpMetadata };
    return {
      key, size: item.bytes.length, httpMetadata, uploaded: item.uploaded,
      writeHttpMetadata(headers) {
        if (httpMetadata.contentType) headers.set('Content-Type', httpMetadata.contentType);
        if (httpMetadata.contentDisposition) headers.set('Content-Disposition', httpMetadata.contentDisposition);
        if (httpMetadata.cacheControl) headers.set('Cache-Control', httpMetadata.cacheControl);
      },
    };
  }

  function resolveRange(range, size) {
    if (!range) return { offset: 0, length: size };
    let offset, length;
    if (range.suffix !== undefined) {
      length = Math.min(range.suffix, size);
      offset = size - length;
    } else {
      offset = range.offset ?? 0;
      length = range.length ?? size - offset;
    }
    if (offset < 0 || offset > size || length < 0) throw Error('Invalid range');
    return { offset, length: Math.min(length, size - offset) };
  }

  const bucket = {
    async put(key, body, options = {}) {
      calls.put++;
      if (options.onlyIf?.etagDoesNotMatch === '*' && store.has(key)) return null;
      const bytes = await toBytes(body);
      if (bytes.length > maxObjectBytes) throw Error('R2 object too large');
      const previous = store.get(key)?.bytes.length ?? 0;
      if (totalBytes() - previous + bytes.length > maxTotalBytes) throw Error('R2 bucket byte limit exceeded');
      const item = { bytes, httpMetadata: { ...options.httpMetadata }, uploaded: new Date() };
      store.set(key, item);
      return meta(key, item);
    },
    async head(key) {
      calls.head++;
      const item = store.get(key);
      return item ? meta(key, item) : null;
    },
    async get(key, options = {}) {
      calls.get++;
      const item = store.get(key);
      if (!item) return null;
      const range = resolveRange(options.range, item.bytes.length);
      const slice = item.bytes.slice(range.offset, range.offset + range.length);
      return {
        ...meta(key, item),
        range: options.range ? range : undefined,
        body: new Response(slice).body,
        bodyUsed: false,
        async arrayBuffer() { return slice.buffer.slice(0); },
        async text() { return new TextDecoder().decode(slice); },
      };
    },
    async delete(keys) {
      calls.delete++;
      for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key);
    },
  };
  return {
    bucket, calls, store,
    keys: () => [...store.keys()],
    totalBytes,
    resetCalls() { for (const name of Object.keys(calls)) calls[name] = 0; },
  };
}
