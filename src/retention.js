'use strict';

const { query } = require('./db');

function sqlDate(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function daysAgo(days, now = new Date()) {
  return new Date(now.getTime() - days * 24 * 3600 * 1000);
}

function yearsAgo(years, now = new Date()) {
  const date = new Date(now.getTime());
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date;
}

async function runRetentionCleanup(now = new Date()) {
  const expiredBefore = sqlDate(daysAgo(30, now));
  const auditBefore = sqlDate(yearsAgo(1, now));

  const sessions = await query(`DELETE FROM sessions WHERE expires_at <= :cutoff`, { cutoff: expiredBefore });
  const tokens = await query(`DELETE FROM email_tokens WHERE expires_at <= :cutoff`, { cutoff: expiredBefore });
  const audits = await query(`DELETE FROM audit_log WHERE created_at <= :cutoff`, { cutoff: auditBefore });

  return {
    sessions: sessions.affectedRows || 0,
    emailTokens: tokens.affectedRows || 0,
    auditRecords: audits.affectedRows || 0,
    consentRecords: 0,
    anonymizedAccounts: 0,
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
