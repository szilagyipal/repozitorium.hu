'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');
const { closePool, query } = require('../src/db');
const { loadConfig } = require('../src/config');
const { runRetentionCleanup } = require('../src/retention');
const { minimalPdf } = require('../scripts/pdf');

function cookieJar() {
  const cookies = new Map();
  return {
    store(res) {
      const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      for (const line of raw) {
        const [pair] = line.split(';');
        const eq = pair.indexOf('=');
        cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    },
    header() {
      return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
  };
}

describe('consent email and archive', () => {
  let server;
  let base;
  let archiveDir;
  const driveUploads = [];

  before(async () => {
    archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repozitorium-consent-'));
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    process.env.CONSENT_ARCHIVE_DIR = archiveDir;
    process.env.PRIVACY_NOTICE_VERSION = 'privacy-archive-1';
    process.env.PRIVACY_NOTICE_DATE = '2026-12-28';
    process.env.CONSENT_VERSION = 'consent-archive-1';
    const config = loadConfig();
    const created = await createApp({
      config,
      driveArchive: {
        async upload(filename, mimeType, buffer) {
          driveUploads.push({ filename, mimeType, size: buffer.length });
          return `drive-${driveUploads.length}`;
        },
      },
    });
    await new Promise((resolve) => {
      server = created.app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closePool();
    fs.rmSync(archiveDir, { recursive: true, force: true });
  });

  async function request(jar, pathName, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (jar) headers.cookie = jar.header();
    const res = await fetch(`${base}${pathName}`, { ...options, headers, redirect: 'manual' });
    if (jar) jar.store(res);
    return res;
  }

  it('emails and archives registration privacy consent and a submission declaration, and never deletes them', async () => {
    const jar = cookieJar();
    const email = `consent-${Date.now()}@example.invalid`;
    const registered = await request(jar, '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        display_name: 'Consent Author',
        email,
        password: 'long-enough-password',
        ack_privacy: '1',
      }),
    });
    assert.equal(registered.status, 302);

    const users = await query(`SELECT * FROM users WHERE email = :email`, { email });
    const registration = await query(
      `SELECT * FROM consent_records WHERE user_id = :id AND record_type = 'registration'`,
      { id: users[0].id }
    );
    assert.equal(registration.length, 1);
    const registrationMail = await query(
      `SELECT * FROM preview_emails WHERE to_email = :email AND (subject LIKE '%privacy%' OR subject LIKE '%adatvédelmi%') ORDER BY id DESC`,
      { email }
    );
    assert.ok(registrationMail[0]);
    assert.match(registrationMail[0].body_text, /Consent Author/);
    assert.match(registrationMail[0].body_text, /privacy-archive-1/);
    assert.match(registrationMail[0].body_text, /UTC/);
    assert.match(registrationMail[0].body_text, /Europe\/Budapest/);
    assert.ok(fs.existsSync(registration[0].archive_local_markdown));
    assert.ok(fs.existsSync(registration[0].archive_local_json));

    const mail = await query(`SELECT * FROM preview_emails WHERE to_email = :email ORDER BY id DESC`, { email });
    const token = mail.find((row) => /token=/.test(row.body_text)).body_text.match(/token=([a-f0-9]+)/)[1];
    await request(jar, `/verify?token=${token}`);
    await request(jar, '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password: 'long-enough-password' }),
    });
    const submitHtml = await (await request(jar, '/submit')).text();
    assert.match(submitHtml, /three-month re-screening|háromhavonta/);
    assert.match(submitHtml, /name="consent_deposit"/);
    assert.match(submitHtml, /name="doi_choice"/);
    assert.match(submitHtml, /name="consent_zenodo"/);
    assert.match(submitHtml, /CC BY 4.0/);
    const csrf = (submitHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const incomplete = new FormData();
    incomplete.set('_csrf', csrf);
    incomplete.set('title', `Missing deposit ${Date.now()}`);
    incomplete.set('abstract', 'Consent archive test.');
    incomplete.set('authors', 'Consent Author');
    incomplete.set('doi_choice', 'none');
    incomplete.set('consent_zenodo', '1');
    incomplete.set('ack_privacy', '1');
    incomplete.set('consent_screening', '1');
    incomplete.set('consent_publication', '1');
    incomplete.set('consent_training', '1');
    incomplete.set('consent_recheck', '1');
    incomplete.set('coauthors_agreed', '1');
    incomplete.set('paper', new Blob([minimalPdf('missing-deposit', 'body')], { type: 'application/pdf' }), 'paper.pdf');
    const rejected = await request(jar, '/submit', { method: 'POST', body: incomplete });
    assert.equal(rejected.status, 302);
    assert.equal(rejected.headers.get('location'), '/submit');
    const form = new FormData();
    form.set('_csrf', csrf);
    const title = `Consent paper ${Date.now()}`;
    form.set('title', title);
    form.set('abstract', 'Consent archive test.');
    form.set('authors', 'Consent Author');
    form.set('doi_choice', 'none');
    form.set('consent_zenodo', '1');
    form.set('ack_privacy', '1');
    form.set('consent_screening', '1');
    form.set('consent_publication', '1');
    form.set('consent_training', '1');
    form.set('consent_recheck', '1');
    form.set('consent_deposit', '1');
    form.set('coauthors_agreed', '1');
    form.set('paper', new Blob([minimalPdf(title, 'body')], { type: 'application/pdf' }), 'paper.pdf');
    const submitted = await request(jar, '/submit', { method: 'POST', body: form });
    assert.equal(submitted.status, 302);

    const papers = await query(`SELECT * FROM papers WHERE title = :title`, { title });
    const submission = await query(
      `SELECT * FROM consent_records WHERE paper_id = :id AND record_type = 'submission'`,
      { id: papers[0].id }
    );
    assert.equal(submission.length, 1);
    assert.equal(submission[0].consent_recheck, 1);
    assert.equal(submission[0].consent_deposit, 1);
    assert.equal(submission[0].consent_version, 'consent-archive-1');
    const submissionMail = await query(`SELECT * FROM preview_emails WHERE to_email = :email ORDER BY id DESC`, { email });
    assert.match(submissionMail[0].body_text, new RegExp(title));
    assert.match(submissionMail[0].body_text, new RegExp(papers[0].public_id));
    assert.match(submissionMail[0].body_text, /Right to deposit and publish under CC BY 4.0: yes|Jogosultság a feltöltésre és a CC BY 4.0 közzétételre: igen/);
    assert.match(submissionMail[0].body_text, /consent-archive-1/);
    assert.ok(driveUploads.length >= 4);

    const localMarkdown = submission[0].archive_local_markdown;
    const deleteCsrf = ((await (await request(jar, '/account/delete')).text()).match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    await request(jar, '/account/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: deleteCsrf, published_choice: 'keep' }),
    });
    await runRetentionCleanup(new Date('2035-01-01T00:00:00Z'));

    const remaining = await query(`SELECT * FROM consent_records WHERE user_id = :id`, { id: users[0].id });
    assert.equal(remaining.length, 2);
    assert.ok(fs.existsSync(localMarkdown));
    assert.ok(fs.existsSync(registration[0].archive_local_markdown));
  });
});
