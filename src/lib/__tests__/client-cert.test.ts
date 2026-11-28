import Module, { createRequire } from 'node:module';
import { expect, it, vi } from 'vitest';

it('reads exact native client-certificate response bytes without constructing a Blob', async () => {
  const require = createRequire(import.meta.url);
  const moduleId = require.resolve('react-native');
  const previous = require.cache[moduleId];
  const bytes = Uint8Array.from([0, 1, 127, 128, 255]);
  const fetchSecure = vi.fn(async () => ({ status: 200, statusText: 'OK', headers: { 'Content-Type': 'application/octet-stream' },
    bodyBase64: Buffer.from(bytes).toString('base64') }));
  const fixture = new Module(moduleId);
  fixture.exports = { Platform: { OS: 'android' }, NativeModules: { BulwarkClientCert: {
    getAlias: async () => 'synthetic-device-alias', fetchSecure,
  } } };
  require.cache[moduleId] = fixture;
  const BrowserBlob = globalThis.Blob;
  vi.stubGlobal('Blob', class extends BrowserBlob {
    constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
      if (parts.some(part => part instanceof ArrayBuffer || ArrayBuffer.isView(part)))
        throw new Error("Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported");
      super(parts, options);
    }
  });
  try {
    const { secureFetch } = await import('../client-cert');
    const response = await secureFetch('https://mail.example.test/download');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(fetchSecure).toHaveBeenCalledOnce();
  } finally {
    if (previous) require.cache[moduleId] = previous;
    else delete require.cache[moduleId];
    vi.unstubAllGlobals();
  }
});
