'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { closePool, query } = require('../src/db');
const { minimalPdf } = require('../scripts/pdf');
const { loadConfig } = require('../src/config');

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

describe('deletion and withdrawal', () => {
  let server;
  let base;
  let config;

  before(async () => {
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    config = loadConfig();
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

  async function request(jar, path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (jar) headers.cookie = jar.header();
    const res = await fetch(`${base}${path}`, { ...options, headers, redirect: 'manual' });
    if (jar) jar.store(res);
    return res;
  }

  async function csrfFrom(jar, path) {
    const html = await (await request(jar, path)).text();
    return (html.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
  }

  async function registerAuthor(label) {
    const jar = cookieJar();
    const email = `${label}-${Date.now()}@example.invalid`;
    await request(jar, '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        display_name: 'Törlés Szerző',
        email,
        password: 'long-enough-password',
        ack_privacy: '1',
      }),
    });
    const mail = await query(`SELECT * FROM preview_emails WHERE to_email = :email ORDER BY id DESC`, { email });
    const token = mail[0].body_text.match(/token=([a-f0-9]+)/)[1];
    await request(jar, `/verify?token=${token}`);
    await request(jar, '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password: 'long-enough-password' }),
    });
    const profileCsrf = await csrfFrom(jar, '/account/profile');
    await request(jar, '/account/profile', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        _csrf: profileCsrf,
        display_name: 'Törlés Szerző',
        mtmt_id: '10000001',
        mtmt_url: 'https://m2.mtmt.hu/gui2/?type=authors&mode=browse&sel=authors10000001',
        orcid: '0000-0001-2345-6789',
        affiliation: 'Példa Egyetem',
      }),
    });
    const users = await query(`SELECT * FROM users WHERE email = :email`, { email });
    return { jar, email, user: users[0] };
  }

  async function submitPaper(jar, title) {
    const csrf = await csrfFrom(jar, '/submit');
    const form = new FormData();
    form.set('_csrf', csrf);
    form.set('title', title);
    form.set('abstract', 'Törlési teszt.');
    form.set('authors', 'Törlés Szerző');
    form.set('doi_choice', 'none');
    form.set('consent_zenodo', '1');
    form.set('references', 'Example reference.');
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
    return papers[0];
  }

  async function screenPaper(paper) {
    const jobs = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id`, { id: paper.id });
    for (const name of ['model-a', 'model-b']) {
      const res = await fetch(`${base}/api/screening/jobs/${jobs[0].id}/models`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.screeningApiToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model_name: name,
          citation_accuracy: 8,
          originality: 7,
          methodology: 8,
          findings: { note: name },
        }),
      });
      assert.equal(res.status, 200);
    }
    return jobs[0];
  }

  async function assertScreeningGone(paperId, jobId) {
    const papers = await query(`SELECT * FROM papers WHERE id = :id`, { id: paperId });
    const jobs = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id`, { id: paperId });
    const results = await query(`SELECT * FROM screening_results WHERE paper_id = :id`, { id: paperId });
    const runs = await query(`SELECT * FROM screening_model_runs WHERE job_id = :id`, { id: jobId });
    const rechecks = await query(`SELECT * FROM rechecks WHERE paper_id = :id`, { id: paperId });
    assert.equal(papers.length, 0);
    assert.equal(jobs.length, 0);
    assert.equal(results.length, 0);
    assert.equal(runs.length, 0);
    assert.equal(rechecks.length, 0);
  }

  it('deletes an unpublished paper, its screening data, and rejects a late model result', async () => {
    const author = await registerAuthor('delete-paper');
    const paper = await submitPaper(author.jar, `Törlendő kézirat ${Date.now()}`);
    const job = await screenPaper(paper);
    const consentsBefore = await query(`SELECT * FROM consent_records WHERE user_id = :id`, { id: author.user.id });
    assert.equal(consentsBefore.filter((row) => row.record_type === 'registration').length, 1);
    assert.equal(consentsBefore.filter((row) => row.record_type === 'submission').length, 1);

    const csrf = await csrfFrom(author.jar, `/account/papers/${paper.id}`);
    const deleted = await request(author.jar, `/account/papers/${paper.id}/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf }),
    });
    assert.equal(deleted.status, 302);
    await assertScreeningGone(paper.id, job.id);

    const late = await fetch(`${base}/api/screening/jobs/${job.id}/models`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.screeningApiToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model_name: 'late-model',
        citation_accuracy: 6,
        originality: 6,
        methodology: 6,
        findings: {},
      }),
    });
    assert.equal(late.status, 404);
    await assertScreeningGone(paper.id, job.id);

    const consentsAfter = await query(`SELECT * FROM consent_records WHERE user_id = :id`, { id: author.user.id });
    assert.ok(consentsAfter.length >= 2);
    assert.equal(consentsAfter.filter((row) => row.record_type === 'submission')[0].paper_id, null);
  });

  it('withdraws a published paper, keeps the notice, and removes results and rechecks', async () => {
    const author = await registerAuthor('withdraw-paper');
    const paper = await submitPaper(author.jar, `Visszavonandó tanulmány ${Date.now()}`);
    const job = await screenPaper(paper);
    const publishCsrf = await csrfFrom(author.jar, `/account/papers/${paper.id}`);
    const published = await request(author.jar, `/account/papers/${paper.id}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: publishCsrf }),
    });
    assert.equal(published.status, 302);
    const rechecks = await query(`SELECT * FROM rechecks WHERE paper_id = :id`, { id: paper.id });
    assert.equal(rechecks.length, 1);

    const withdrawCsrf = await csrfFrom(author.jar, `/account/papers/${paper.id}`);
    const withdrawn = await request(author.jar, `/account/papers/${paper.id}/withdraw`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: withdrawCsrf }),
    });
    assert.equal(withdrawn.status, 302);
    await assertScreeningGone(paper.id, job.id);

    const notice = await request(null, `/withdrawn/${paper.public_id}`);
    assert.equal(notice.status, 200);
    const redirected = await request(null, `/papers/${paper.public_id}`);
    assert.equal(redirected.status, 302);
    const download = await request(null, `/papers/${paper.public_id}/download`);
    assert.equal(download.status, 404);

    const lateRecheck = await fetch(`${base}/api/screening/rechecks/${rechecks[0].id}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.screeningApiToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ summary: 'late' }),
    });
    assert.equal(lateRecheck.status, 404);
    const rechecksAfter = await query(`SELECT * FROM rechecks WHERE paper_id = :id`, { id: paper.id });
    assert.equal(rechecksAfter.length, 0);
  });

  it('clears profile identifiers on account deletion and keeps a retained published paper', async () => {
    const author = await registerAuthor('keep-published');
    const paper = await submitPaper(author.jar, `Megtartott tanulmány ${Date.now()}`);
    await screenPaper(paper);
    const publishCsrf = await csrfFrom(author.jar, `/account/papers/${paper.id}`);
    await request(author.jar, `/account/papers/${paper.id}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: publishCsrf }),
    });

    const deleteCsrf = await csrfFrom(author.jar, '/account/delete');
    const deleted = await request(author.jar, '/account/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: deleteCsrf, published_choice: 'keep' }),
    });
    assert.equal(deleted.status, 302);

    const users = await query(`SELECT * FROM users WHERE id = :id`, { id: author.user.id });
    assert.equal(users[0].mtmt_id, '');
    assert.equal(users[0].mtmt_url, '');
    assert.equal(users[0].orcid, '');
    assert.equal(users[0].affiliation, '');
    assert.equal(users[0].display_name, '');
    assert.ok(users[0].deleted_at);

    const kept = await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id });
    const results = await query(`SELECT * FROM screening_results WHERE paper_id = :id`, { id: paper.id });
    assert.equal(kept.length, 1);
    assert.equal(kept[0].status, 'published');
    assert.equal(results.length, 1);
    const consents = await query(`SELECT * FROM consent_records WHERE user_id = :id`, { id: author.user.id });
    assert.ok(consents.length >= 2);
  });

  it('deletes unpublished submissions and withdraws published papers when the account chooses withdrawal', async () => {
    const author = await registerAuthor('withdraw-account');
    const unpublished = await submitPaper(author.jar, `Fióktörlés kézirat ${Date.now()}`);
    const unpublishedJob = (await query(`SELECT * FROM screening_jobs WHERE paper_id = :id`, { id: unpublished.id }))[0];
    const publishedPaper = await submitPaper(author.jar, `Fióktörlés tanulmány ${Date.now()}`);
    const publishedJob = await screenPaper(publishedPaper);
    const publishCsrf = await csrfFrom(author.jar, `/account/papers/${publishedPaper.id}`);
    await request(author.jar, `/account/papers/${publishedPaper.id}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: publishCsrf }),
    });

    const deleteCsrf = await csrfFrom(author.jar, '/account/delete');
    const deleted = await request(author.jar, '/account/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: deleteCsrf, published_choice: 'withdraw' }),
    });
    assert.equal(deleted.status, 302);
    await assertScreeningGone(unpublished.id, unpublishedJob.id);
    await assertScreeningGone(publishedPaper.id, publishedJob.id);
    const notice = await query(`SELECT * FROM withdrawal_notices WHERE paper_public_id = :id`, { id: publishedPaper.public_id });
    assert.equal(notice.length, 1);
    const users = await query(`SELECT mtmt_id, orcid, affiliation FROM users WHERE id = :id`, { id: author.user.id });
    assert.equal(users[0].mtmt_id, '');
    assert.equal(users[0].orcid, '');
    assert.equal(users[0].affiliation, '');
  });
});
