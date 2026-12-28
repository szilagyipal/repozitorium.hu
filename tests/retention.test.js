'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { closePool, query } = require('../src/db');
const { loadConfig } = require('../src/config');
const { runRetentionCleanup } = require('../src/retention');

describe('retention cleanup', () => {
  let server;
  let base;

  before(async () => {
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.PRIVACY_NOTICE_VERSION = 'privacy-test-1';
    process.env.PRIVACY_NOTICE_DATE = '2026-12-27';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    const config = loadConfig();
    const created = await createApp({ config });
    await new Promise((resolve) => {
      server = created.app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closePool();
  });

  it('shows the privacy notice version and date', async () => {
    const html = await (await fetch(`${base}/privacy`)).text();
    assert.match(html, /privacy-test-1/);
    assert.match(html, /2026-12-27/);
  });

  it('deletes expired credentials and old audit rows, and keeps consent records', async () => {
    const now = new Date('2026-12-27T00:00:00Z');
    const deletedEmail = `deleted-retention-${Date.now()}@example.invalid`;
    const activeEmail = `active-retention-${Date.now()}@example.invalid`;
    await query(
      `INSERT INTO users (email, password_hash, display_name, locale, created_at, deleted_at)
       VALUES (:email, 'deleted', '', 'hu', '2018-01-01 00:00:00', '2021-12-01 00:00:00')`,
      { email: deletedEmail }
    );
    const users = await query(`SELECT id FROM users WHERE email = :email`, { email: deletedEmail });
    const userId = users[0].id;
    await query(
      `INSERT INTO consent_records
        (user_id, paper_id, privacy_notice_version, consent_version, acknowledged_privacy, consent_ai_screening,
         consent_publication_after_confirm, consent_ai_training, coauthors_agreed, locale, paper_closed_at, created_at)
       VALUES (:user, NULL, 'v1', 'v1', 1, 1, 1, 1, 1, 'hu', '2021-12-01 00:00:00', '2021-01-01 00:00:00')`,
      { user: userId }
    );
    await query(
      `INSERT INTO users (email, password_hash, display_name, locale, created_at)
       VALUES (:email, 'hash', 'Active', 'hu', '2026-01-01 00:00:00')`,
      { email: activeEmail }
    );
    const active = await query(`SELECT id FROM users WHERE email = :email`, { email: activeEmail });
    await query(
      `INSERT INTO consent_records
        (user_id, paper_id, privacy_notice_version, consent_version, acknowledged_privacy, consent_ai_screening,
         consent_publication_after_confirm, consent_ai_training, coauthors_agreed, locale, created_at)
       VALUES (:user, NULL, 'v1', 'v1', 1, 1, 1, 1, 1, 'hu', '2026-01-01 00:00:00')`,
      { user: active[0].id }
    );
    const stamp = String(Date.now()).padStart(16, '0');
    const oldSessionHash = `a${stamp}`.padEnd(64, 'a');
    const recentSessionHash = `c${stamp}`.padEnd(64, 'c');
    const oldTokenHash = `e${stamp}`.padEnd(64, 'e');
    await query(
      `INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at, created_at)
       VALUES (:user, :hash, :csrf, '2026-10-01 00:00:00', '2026-09-01 00:00:00')`,
      { user: active[0].id, hash: oldSessionHash, csrf: 'b'.repeat(64) }
    );
    await query(
      `INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at, created_at)
       VALUES (:user, :hash, :csrf, '2026-12-20 00:00:00', '2026-12-01 00:00:00')`,
      { user: active[0].id, hash: recentSessionHash, csrf: 'd'.repeat(64) }
    );
    await query(
      `INSERT INTO email_tokens (user_id, token_hash, purpose, expires_at, created_at)
       VALUES (:user, :hash, 'verify', '2026-10-01 00:00:00', '2026-09-01 00:00:00')`,
      { user: active[0].id, hash: oldTokenHash }
    );
    const auditActor = `retention-${Date.now()}`;
    await query(
      `INSERT INTO audit_log (actor, action, detail_json, created_at)
       VALUES (:actor, 'submit', '{}', '2025-01-01 00:00:00')`,
      { actor: auditActor }
    );
    await query(
      `INSERT INTO audit_log (actor, action, detail_json, created_at)
       VALUES (:actor, 'submit', '{}', '2026-12-01 00:00:00')`,
      { actor: auditActor }
    );
    const noticeId = `retention-notice-${Date.now()}`;
    await query(
      `INSERT INTO withdrawal_notices (paper_public_id, title, author_names, withdrawn_at)
       VALUES (:id, 'Kept notice', 'Author', '2020-01-01 00:00:00')`,
      { id: noticeId }
    );

    await runRetentionCleanup(now);

    const oldSessions = await query(`SELECT id FROM sessions WHERE token_hash = :hash`, { hash: oldSessionHash });
    const recentSessions = await query(`SELECT id FROM sessions WHERE token_hash = :hash`, { hash: recentSessionHash });
    const oldTokens = await query(`SELECT id FROM email_tokens WHERE token_hash = :hash`, { hash: oldTokenHash });
    const oldAudit = await query(`SELECT id FROM audit_log WHERE actor = :actor AND created_at = '2025-01-01 00:00:00'`, {
      actor: auditActor,
    });
    const recentAudit = await query(`SELECT id FROM audit_log WHERE actor = :actor AND created_at = '2026-12-01 00:00:00'`, {
      actor: auditActor,
    });
    const deletedUser = await query(`SELECT id FROM users WHERE id = :id`, { id: userId });
    const oldConsent = await query(`SELECT id FROM consent_records WHERE user_id = :id`, { id: userId });
    const activeConsent = await query(`SELECT id FROM consent_records WHERE user_id = :id`, { id: active[0].id });
    const notice = await query(`SELECT id FROM withdrawal_notices WHERE paper_public_id = :id`, {
      id: noticeId,
    });

    assert.equal(oldSessions.length, 0);
    assert.equal(recentSessions.length, 1);
    assert.equal(oldTokens.length, 0);
    assert.equal(oldAudit.length, 0);
    assert.equal(recentAudit.length, 1);
    assert.equal(oldConsent.length, 1);
    assert.equal(deletedUser.length, 1);
    assert.equal(activeConsent.length, 1);
    assert.equal(notice.length, 1);
  });
});
