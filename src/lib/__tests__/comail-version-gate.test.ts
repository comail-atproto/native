import { beforeEach, expect, it, vi } from 'vitest';
import * as WebBrowser from 'expo-web-browser';
vi.mock('../client-cert', () => ({ secureFetch: vi.fn() }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.2.3', extra: { commit: 'abcdefg' } }, platform: { ios: { buildNumber: '42' } } } }));
import { secureFetch } from '../client-cert';
import { comailFetch } from '../../api/comail';
const request = vi.mocked(secureFetch);
const browser = vi.mocked(WebBrowser.openAuthSessionAsync);
const version = '1.2.3(42)+abcdefg';
let loginToComail: typeof import('../comail-login').loginToComail;
beforeEach(async () => { vi.resetModules(); vi.resetAllMocks(); ({ loginToComail } = await import('../comail-login')); });
const signIn = { flow: 'password', server_url: 'https://inbox.comail.at', username: 'reader@comail.at', password: 'synthetic',
  comail: { inboxUrl: 'https://inbox.comail.at', did: 'did:plc:abcdefghijklmnopqrstuvwx', groupwareEnabled: false, sessionToken: 'synthetic-session', mailMode: 'pds' as const } };
const callback = () => browser.mockImplementation(async (url, redirect) => ({ type: 'success',
  url: `${redirect}#code=${'a'.repeat(64)}&state=${new URL(url).searchParams.get('state')}` }));

it.each([undefined, '1', 1])('adds login version fields only for the supported string protocol: %s', async (mailProtocol) => {
  request.mockResolvedValueOnce(Response.json({ protocol: 'comail-native-v1', ...(mailProtocol === undefined ? {} : { mailProtocol }) }))
    .mockResolvedValueOnce(Response.json(signIn));
  callback();
  await loginToComail();
  const query = new URL(browser.mock.calls[0][0]).searchParams;
  expect(query.get('mail_protocol')).toBe(mailProtocol === '1' ? '1' : null);
  expect(query.get('client_version')).toBe(mailProtocol === '1' ? version : null);
  expect(request.mock.calls[1][1]?.headers).toMatchObject({ 'X-Comail-Mail-Protocol': '1', 'X-Comail-Client-Version': version });
});

it('shows the server update message when redemption refuses the client', async () => {
  request.mockResolvedValueOnce(Response.json({ protocol: 'comail-native-v1', mailProtocol: '1' }))
    .mockResolvedValueOnce(Response.json({ error: 'client_update_required', message: 'Update Comail to access your PDS mailbox.' }, { status: 403 }));
  callback();
  await expect(loginToComail()).rejects.toThrow('Update Comail to access your PDS mailbox.');
});

it('identifies this build on native services and preserves a clear update error', async () => {
  request.mockResolvedValueOnce(Response.json({ error: 'client_update_required', message: 'Update Comail to access your PDS mailbox.' }, { status: 403 }));
  const connection = { accountId: signIn.comail.did, authHeader: 'Basic synthetic', comailAccount: signIn.comail };
  await expect(comailFetch(connection, '/mail/bootstrap')).rejects.toThrow('Update Comail to access your PDS mailbox.');
  expect(request.mock.calls[0][1]?.headers).toMatchObject({ 'X-Comail-Mail-Protocol': '1', 'X-Comail-Client-Version': version });
  expect(request).toHaveBeenCalledOnce();
});
