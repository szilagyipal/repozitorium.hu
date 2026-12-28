'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  isBlockedIp,
  parseHttpUrl,
  resolvePublicAddresses,
  createSafeFetcher,
  SafeFetchError,
} = require('../src/safe-fetch');

describe('SSRF protection', () => {
  it('blocks loopback, private, link-local, and metadata addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.8',
      '192.168.1.20',
      '172.16.0.4',
      '169.254.169.254',
      '169.254.1.1',
      '0.0.0.0',
      '::1',
      'fc00::1',
      'fe80::1',
    ]) {
      assert.equal(isBlockedIp(ip), true, ip);
    }
    assert.equal(isBlockedIp('8.8.8.8'), false);
    assert.equal(isBlockedIp('1.1.1.1'), false);
  });

  it('allows only http and https URLs', () => {
    assert.equal(parseHttpUrl('https://example.org/paper').protocol, 'https:');
    assert.throws(() => parseHttpUrl('file:///etc/passwd'), SafeFetchError);
    assert.throws(() => parseHttpUrl('ftp://example.org/paper.pdf'), SafeFetchError);
    assert.throws(() => parseHttpUrl('https://user:pass@example.org/'), SafeFetchError);
  });

  it('rejects hostnames that resolve to private addresses', async () => {
    await assert.rejects(
      () => resolvePublicAddresses('internal.example', async () => ['10.1.2.3']),
      (err) => err.code === 'blocked_address'
    );
    await assert.rejects(
      () => resolvePublicAddresses('127.0.0.1', async () => ['8.8.8.8']),
      (err) => err.code === 'blocked_address'
    );
  });

  it('revalidates redirect targets and enforces the redirect limit', async () => {
    const fetcher = createSafeFetcher({
      lookup: async (hostname) => {
        if (hostname === 'public.example') return ['8.8.8.8'];
        if (hostname === 'evil.example') return ['127.0.0.1'];
        return ['1.1.1.1'];
      },
      requestImpl: async ({ url }) => {
        if (url.startsWith('https://public.example/start')) {
          return { status: 302, headers: { location: 'https://evil.example/secret' }, buffer: Buffer.alloc(0), url };
        }
        if (url.startsWith('https://public.example/loop')) {
          return { status: 302, headers: { location: 'https://public.example/loop' }, buffer: Buffer.alloc(0), url };
        }
        return { status: 200, headers: { 'content-type': 'text/plain' }, buffer: Buffer.from('ok'), url };
      },
      maxRedirects: 2,
    });

    await assert.rejects(() => fetcher.fetchUrl('https://public.example/start'), (err) => err.code === 'blocked_address');
    await assert.rejects(() => fetcher.fetchUrl('https://public.example/loop'), (err) => err.code === 'too_many_redirects');
    const ok = await fetcher.fetchUrl('https://public.example/ok');
    assert.equal(ok.buffer.toString(), 'ok');
  });
});
