'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createMailer, ALLOWED_GRAPH_SENDER } = require('../src/mail');
const { loadConfig } = require('../src/config');

function graphConfig(overrides = {}) {
  return {
    previewMode: false,
    mail: {
      transport: 'graph',
      from: ALLOWED_GRAPH_SENDER,
      host: 'smtp.example.invalid',
      port: 587,
      secure: false,
      user: '',
      password: '',
      graph: {
        tenantId: 'tenant-id',
        clientId: 'client-id',
        clientSecret: 'client-secret',
      },
      ...overrides,
    },
  };
}

describe('Microsoft Graph mail transport', () => {
  it('recommends Graph outside preview and keeps preview mail local', () => {
    const previousPreview = process.env.PREVIEW_MODE;
    const previousTransport = process.env.MAIL_TRANSPORT;
    try {
      process.env.PREVIEW_MODE = '1';
      delete process.env.MAIL_TRANSPORT;
      assert.equal(loadConfig().mail.transport, 'preview');

      process.env.PREVIEW_MODE = '0';
      delete process.env.MAIL_TRANSPORT;
      assert.equal(loadConfig().mail.transport, 'graph');
      assert.equal(loadConfig().mail.from, ALLOWED_GRAPH_SENDER);
    } finally {
      if (previousPreview === undefined) delete process.env.PREVIEW_MODE;
      else process.env.PREVIEW_MODE = previousPreview;
      if (previousTransport === undefined) delete process.env.MAIL_TRANSPORT;
      else process.env.MAIL_TRANSPORT = previousTransport;
    }
  });

  it('sends through Graph with mocked token and sendMail requests', async () => {
    const calls = [];
    const fetchMock = async (url, options) => {
      calls.push({ url, options });
      if (String(url).includes('/oauth2/v2.0/token')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: 'token-1', expires_in: 3600 }),
        };
      }
      if (String(url).includes('/sendMail')) {
        return { ok: true, status: 202, json: async () => ({}) };
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    const mailer = createMailer(graphConfig(), { fetch: fetchMock });
    const result = await mailer.send({
      to: 'author@example.invalid',
      subject: 'Verify',
      text: 'Hello',
    });

    assert.equal(result.transport, 'graph');
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /^https:\/\/login\.microsoftonline\.com\/tenant-id\/oauth2\/v2\.0\/token$/);
    assert.equal(calls[0].options.method, 'POST');
    assert.match(String(calls[0].options.body), /grant_type=client_credentials/);
    assert.match(String(calls[0].options.body), /scope=https%3A%2F%2Fgraph\.microsoft\.com%2F\.default/);
    assert.equal(
      calls[1].url,
      'https://graph.microsoft.com/v1.0/users/repozitorium%40jovogazdasag.eu/sendMail'
    );
    const payload = JSON.parse(calls[1].options.body);
    assert.equal(payload.message.from.emailAddress.address, ALLOWED_GRAPH_SENDER);
    assert.equal(payload.message.toRecipients[0].emailAddress.address, 'author@example.invalid');
    assert.equal(calls[1].options.headers.authorization, 'Bearer token-1');
  });

  it('rejects any Graph sender other than the project mailbox', async () => {
    let called = false;
    const mailer = createMailer(
      graphConfig({ from: 'other@jovogazdasag.eu' }),
      {
        fetch: async () => {
          called = true;
          throw new Error('Graph should not be called');
        },
      }
    );
    await assert.rejects(
      () => mailer.send({ to: 'author@example.invalid', subject: 'x', text: 'y' }),
      /only from repozitorium@jovogazdasag\.eu/
    );
    assert.equal(called, false);
  });

  it('does not fall back to SMTP when Graph sending fails', async () => {
    const urls = [];
    const mailer = createMailer(graphConfig(), {
      fetch: async (url) => {
        urls.push(String(url));
        if (String(url).includes('/oauth2/v2.0/token')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ access_token: 'token-1', expires_in: 3600 }),
          };
        }
        return { ok: false, status: 403, json: async () => ({}) };
      },
    });

    await assert.rejects(
      () => mailer.send({ to: 'author@example.invalid', subject: 'x', text: 'y' }),
      /sendMail failed/
    );
    assert.equal(urls.some((url) => url.includes('smtp')), false);
    assert.equal(urls.filter((url) => url.includes('/sendMail')).length, 1);
  });

  it('does not call Graph while preview mode is on', async () => {
    let called = false;
    const mailer = createMailer(
      {
        previewMode: true,
        mail: {
          transport: 'graph',
          from: ALLOWED_GRAPH_SENDER,
          graph: { tenantId: 't', clientId: 'c', clientSecret: 's' },
        },
      },
      {
        fetch: async () => {
          called = true;
          throw new Error('Preview must not call Graph');
        },
      }
    );
    try {
      await mailer.send({ to: 'author@example.invalid', subject: 'x', text: 'y' });
    } catch (err) {
      assert.doesNotMatch(String(err.message), /Preview must not call Graph/);
    }
    assert.equal(called, false);
  });
});
