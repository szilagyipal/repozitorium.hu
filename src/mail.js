'use strict';

const nodemailer = require('nodemailer');
const { query } = require('./db');
const { nowSql } = require('./crypto-util');

const ALLOWED_GRAPH_SENDER = 'repozitorium@jovogazdasag.eu';
const GRAPH_SCOPE = 'https://graph.microsoft.com/.default';

function createMailer(config, options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  let cachedToken = null;

  async function sendPreview({ to, subject, text }) {
    await query(
      `INSERT INTO preview_emails (to_email, from_email, subject, body_text, created_at)
       VALUES (:to, :from, :subject, :text, :created)`,
      {
        to,
        from: config.mail.from,
        subject,
        text,
        created: nowSql(),
      }
    );
    return { preview: true };
  }

  async function sendSmtp({ to, subject, text }) {
    if (!config.mail.host) {
      throw new Error('SMTP_HOST is required when MAIL_TRANSPORT=smtp');
    }
    if (!config.mail.secure && config.mail.port !== 587 && config.mail.port !== 465) {
      throw new Error('SMTP must use an encrypted port (587 STARTTLS or 465 SMTPS)');
    }

    const transporter = nodemailer.createTransport({
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.secure || config.mail.port === 465,
      requireTLS: !config.mail.secure,
      auth: config.mail.user
        ? { user: config.mail.user, pass: config.mail.password }
        : undefined,
    });

    await transporter.sendMail({
      from: config.mail.from,
      to,
      subject,
      text,
    });
    return { preview: false, transport: 'smtp' };
  }

  function assertGraphSender() {
    if (config.mail.from !== ALLOWED_GRAPH_SENDER) {
      throw new Error(`Graph mail may send only from ${ALLOWED_GRAPH_SENDER}`);
    }
  }

  function assertGraphConfigured() {
    const graph = config.mail.graph || {};
    if (!graph.tenantId || !graph.clientId || !graph.clientSecret) {
      throw new Error('Microsoft Graph mail requires MS_GRAPH_TENANT_ID, MS_GRAPH_CLIENT_ID, and MS_GRAPH_CLIENT_SECRET');
    }
  }

  async function getGraphToken() {
    const now = Date.now();
    if (cachedToken && cachedToken.expiresAt > now + 60_000) {
      return cachedToken.accessToken;
    }

    assertGraphConfigured();
    const graph = config.mail.graph;
    const body = new URLSearchParams({
      client_id: graph.clientId,
      client_secret: graph.clientSecret,
      scope: GRAPH_SCOPE,
      grant_type: 'client_credentials',
    });
    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(graph.tenantId)}/oauth2/v2.0/token`;
    const response = await fetchImpl(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.access_token) {
      throw new Error('Microsoft Graph token request failed');
    }
    cachedToken = {
      accessToken: payload.access_token,
      expiresAt: now + Number(payload.expires_in || 3600) * 1000,
    };
    return cachedToken.accessToken;
  }

  async function sendGraph({ to, subject, text }) {
    assertGraphSender();
    const token = await getGraphToken();
    const sender = encodeURIComponent(ALLOWED_GRAPH_SENDER);
    const response = await fetchImpl(`https://graph.microsoft.com/v1.0/users/${sender}/sendMail`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          subject,
          body: {
            contentType: 'Text',
            content: text,
          },
          from: {
            emailAddress: { address: ALLOWED_GRAPH_SENDER },
          },
          toRecipients: [
            {
              emailAddress: { address: to },
            },
          ],
        },
        saveToSentItems: true,
      }),
    });
    if (response.status !== 202) {
      throw new Error('Microsoft Graph sendMail failed');
    }
    return { preview: false, transport: 'graph' };
  }

  async function send(message) {
    if (config.previewMode) {
      return sendPreview(message);
    }

    const transport = config.mail.transport;
    if (transport === 'graph') {
      return sendGraph(message);
    }
    if (transport === 'smtp') {
      return sendSmtp(message);
    }
    if (transport === 'preview') {
      return sendPreview(message);
    }
    throw new Error(`Unknown MAIL_TRANSPORT: ${transport}`);
  }

  return { send };
}

module.exports = { createMailer, ALLOWED_GRAPH_SENDER };
