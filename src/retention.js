'use strict';

const { query } = require('./db');

function sqlDate(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function yearsAgo(years, now = new Date()) {
  const date = new Date(now.getTime());
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date;
}

function daysAgo(days, now = new Date()) {
  return new Date(now.getTime() - days * 24 * 3600 * 1000);
}

async function runRetentionCleanup(now = new Date()) {
  const expiredBefore = sqlDate(daysAgo(30, now));
  const auditBefore = sqlDate(yearsAgo(1, now));
  const consentBefore = sqlDate(yearsAgo(5, now));

  const sessions = await query(`DELETE FROM sessions WHERE expires_at <= :cutoff`, { cutoff: expiredBefore });
  const tokens = await query(`DELETE FROM email_tokens WHERE expires_at <= :cutoff`, { cutoff: expiredBefore });
  const audits = await query(`DELETE FROM audit_log WHERE created_at <= :cutoff`, { cutoff: auditBefore });
  const consents = await query(
    `DELETE c FROM consent_records c
     INNER JOIN users u ON u.id = c.user_id
     WHERE (u.deleted_at IS NOT NULL AND u.deleted_at <= :cutoff)
        OR (c.paper_closed_at IS NOT NULL AND c.paper_closed_at <= :cutoff)`,
    { cutoff: consentBefore }
  );

  await query(
    `DELETE s FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE u.deleted_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM consent_records c WHERE c.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM papers p WHERE p.submitter_id = u.id)`
  );
  await query(
    `DELETE t FROM email_tokens t
     INNER JOIN users u ON u.id = t.user_id
     WHERE u.deleted_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM consent_records c WHERE c.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM papers p WHERE p.submitter_id = u.id)`
  );
  const users = await query(
    `DELETE FROM users
     WHERE deleted_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM consent_records c WHERE c.user_id = users.id)
       AND NOT EXISTS (SELECT 1 FROM papers p WHERE p.submitter_id = users.id)`
  );

  return {
    sessions: sessions.affectedRows || 0,
    emailTokens: tokens.affectedRows || 0,
    auditRecords: audits.affectedRows || 0,
    consentRecords: consents.affectedRows || 0,
    anonymizedAccounts: users.affectedRows || 0,
  };
}

function startRetentionSchedule(intervalMs = 24 * 3600 * 1000) {
  const timer = setInterval(() => {
    runRetentionCleanup().catch((err) => {
      console.error('Retention cleanup failed', err.message || err);
    });
  }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return timer;
}

module.exports = { runRetentionCleanup, startRetentionSchedule };
