import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../jmap-client', () => ({
  jmapClient: {
    comailAccount: {
      inboxUrl: 'https://inbox.comail.at',
      did: 'did:plc:owner',
      groupwareEnabled: true,
      sessionToken: 'synthetic-native-session',
    },
    accountId: 'mail',
    authHeader: 'Basic synthetic',
  },
}));
vi.mock('../comail', () => ({ comailFetch: vi.fn() }));
import { comailFetch } from '../comail';
import { jmapClient } from '../jmap-client';
import {
  listComailFiles,
  downloadComailFile,
  deleteComailFile,
  prepareComailUpload,
  uploadComailFile,
  MAX_COMAIL_FILE_BYTES,
} from '../comail-files';
const request = vi.mocked(comailFetch);
const file = {
  fileId: `file-${'a'.repeat(64)}`,
  revisionId: `revision-${'b'.repeat(64)}`,
  operationId: `op-${'c'.repeat(64)}`,
  name: 'hello.txt',
  mimeType: 'text/plain',
  size: 5,
  sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  parents: [],
  blob: { cid: 'opaque', mimeType: 'text/plain', size: 5 },
  $type: 'email.atmos.filePersonal.file',
};
beforeEach(() => { vi.clearAllMocks(); Object.assign(jmapClient, { comailAccount: { ...jmapClient.comailAccount } }); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each([0, 1, 2, 3, 16_382, 16_383, 16_384, 1024 * 1024])(
  'encodes %i binary bytes without browser base64 globals',
  (size) => {
    vi.stubGlobal('btoa', undefined);
    const bytes = Uint8Array.from({ length: size }, (_, index) => index % 256);
    const upload = prepareComailUpload('binary.dat', '', bytes);
    expect(upload.bytes).toBe(Buffer.from(bytes).toString('base64'));
    expect(upload.mimeType).toBe('application/octet-stream');
    expect(upload.fileId).toMatch(/^file-[a-f0-9]{64}$/);
    expect(upload.operationId).toMatch(/^op-[a-f0-9]{64}$/);
  },
);

it('rejects oversized uploads before encoding', () => {
  expect(() =>
    prepareComailUpload('large', '', new Uint8Array(MAX_COMAIL_FILE_BYTES + 1)),
  ).toThrow('35 MB');
});

it('loads folders and empty files without rejecting the whole inventory', async () => {
  const empty = { ...file, size: 0, name: 'empty.txt',
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    blob: { ...file.blob, size: 0 } };
  const folder = { ...empty, fileId: `file-${'d'.repeat(64)}`, name: 'Documents', mimeType: 'inode/directory',
    blob: { ...empty.blob, mimeType: 'inode/directory' } };
  request.mockResolvedValueOnce(new Response(JSON.stringify({ actorDID: 'did:plc:owner', files: [folder, empty] })));
  expect(await listComailFiles()).toEqual([folder, empty]);
  request.mockResolvedValueOnce(new Response(new Uint8Array()));
  expect(await downloadComailFile(empty)).toEqual(new Uint8Array());
  request.mockResolvedValueOnce(new Response(JSON.stringify({ actorDID: 'did:plc:owner', files: [{ ...empty, size: -1 }] })));
  await expect(listComailFiles({ force: true })).rejects.toThrow('Invalid');
});

it('verifies upload responses without browser base64 globals', async () => {
  vi.stubGlobal('atob', undefined);
  const input = {
    fileId: file.fileId,
    operationId: file.operationId,
    name: file.name,
    mimeType: file.mimeType,
    bytes: 'aGVsbG8=',
    parents: [],
  };
  request.mockResolvedValueOnce(new Response(JSON.stringify(file)));
  await expect(uploadComailFile(input)).resolves.toMatchObject(file);

  request.mockResolvedValueOnce(
    new Response(JSON.stringify({ ...file, size: 4 })),
  );
  await expect(uploadComailFile(input)).rejects.toThrow('verification failed');
  request.mockResolvedValueOnce(
    new Response(JSON.stringify({ ...file, sha256: '0'.repeat(64) })),
  );
  await expect(uploadComailFile(input)).rejects.toThrow('verification failed');
});

it('accepts only the active DID inventory and verifies downloaded content', async () => {
  request.mockResolvedValueOnce(
    new Response(JSON.stringify({ actorDID: 'did:plc:owner', files: [file] })),
  );
  expect((await listComailFiles())[0].fileId).toBe(file.fileId);
  request.mockResolvedValueOnce(new Response('hello'));
  expect(new TextDecoder().decode(await downloadComailFile(file))).toBe(
    'hello',
  );
  request.mockResolvedValueOnce(new Response('other'));
  await expect(downloadComailFile(file)).rejects.toThrow('verification');
});

it('uses the observed revision when deleting and rejects another DID inventory', async () => {
  request.mockResolvedValueOnce(
    new Response(
      JSON.stringify({ actorDID: 'did:plc:foreign', files: [file] }),
    ),
  );
  await expect(listComailFiles()).rejects.toThrow();
  request.mockResolvedValueOnce(new Response('{"deleted":true}'));
  await deleteComailFile(file);
  const body = JSON.parse(String(request.mock.calls[1][2]?.body));
  expect(body.expectedHeads).toEqual([file.revisionId]);
});

it('discards file content if the account changes while the body is read', async () => {
  const original = jmapClient.comailAccount;
  request.mockResolvedValueOnce({
    arrayBuffer: async () => {
      Object.assign(jmapClient, {
        comailAccount: { ...original, did: 'did:plc:other' },
      });
      return new TextEncoder().encode('hello').buffer;
    },
  } as Response);
  try {
    await expect(downloadComailFile(file)).rejects.toThrow('account changed');
  } finally {
    Object.assign(jmapClient, { comailAccount: original });
  }
});

it('shares inventory reads and reuses the result briefly, with a forced refresh', async () => {
  request.mockImplementation(async () => Response.json({ actorDID: 'did:plc:owner', files: [file] }));
  const [a, b] = await Promise.all([listComailFiles(), listComailFiles()]);
  expect(a).toEqual(b);
  await listComailFiles();
  expect(request).toHaveBeenCalledTimes(1);
  await listComailFiles({ force: true });
  expect(request).toHaveBeenCalledTimes(2);
});

it('discards cached inventory after account changes and retries failures', async () => {
  request.mockImplementation(async () => Response.json({ actorDID: 'did:plc:owner', files: [file] }));
  await listComailFiles();
  Object.assign(jmapClient, { comailAccount: { ...jmapClient.comailAccount } });
  request.mockRejectedValueOnce(new Error('Offline'));
  await expect(listComailFiles()).rejects.toThrow('Offline');
  await expect(listComailFiles()).resolves.toHaveLength(1);
  expect(request).toHaveBeenCalledTimes(3);
});

it('expires the inventory snapshot and clears it after a write or failed refresh', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  request.mockImplementation(async () => Response.json({ actorDID: 'did:plc:owner', files: [file] }));
  await listComailFiles();
  clock.mockReturnValue(31_001);
  await listComailFiles();
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce(Response.json({ deleted: true }));
  await deleteComailFile(file);
  await listComailFiles();
  expect(request).toHaveBeenCalledTimes(4);
  request.mockRejectedValueOnce(new Error('Denied'));
  await expect(listComailFiles({ force: true })).rejects.toThrow('Denied');
  await listComailFiles();
  expect(request).toHaveBeenCalledTimes(6);
});
