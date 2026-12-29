'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { layout } = require('../src/html');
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
    get(name) {
      return cookies.get(name);
    },
  };
}

describe('repozitorium main flows', () => {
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
    const { port } = server.address();
    base = `http://127.0.0.1:${port}`;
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

  it('serves Hungarian by default and can switch to English', async () => {
    const hu = await request(null, '/');
    const huText = await hu.text();
    assert.equal(hu.status, 200);
    assert.match(huText, /Közzétett tanulmányok/);
    assert.match(huText, /agentation\.js/);
    const en = await request(null, '/?lang=en');
    const enText = await en.text();
    assert.match(enText, /Published papers/);
  });

  it('registers, verifies email, submits with consent, screens, publishes, cites, withdraws, and deletes', async () => {
    const jar = cookieJar();
    const email = `author-${Date.now()}@example.invalid`;
    const register = await request(jar, '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        display_name: 'Teszt Szerző',
        email,
        password: 'long-enough-password',
        ack_privacy: '1',
      }),
    });
    assert.equal(register.status, 302);

    const mail = await query(`SELECT * FROM preview_emails WHERE to_email = :email ORDER BY id DESC`, { email });
    assert.ok(mail[0]);
    const token = mail[0].body_text.match(/token=([a-f0-9]+)/)[1];
    const verify = await request(jar, `/verify?token=${token}`);
    assert.equal(verify.status, 200);
    assert.match(await verify.text(), /megerősítettük|verified/i);

    const login = await request(jar, '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password: 'long-enough-password' }),
    });
    assert.equal(login.status, 302);

    const account = await request(jar, '/account');
    const accountHtml = await account.text();
    const csrf = accountHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [];
    const submitPage = await request(jar, '/submit');
    const submitHtml = await submitPage.text();
    const csrfToken = (submitHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    assert.ok(csrfToken);

    const pdf = minimalPdf('Teszt tanulmany', 'Flow test');
    const form = new FormData();
    form.set('_csrf', csrfToken);
    const paperTitle = `Teszt tanulmány a folyamatokhoz ${Date.now()}`;
    form.set('title', paperTitle);
    form.set('abstract', 'Ez egy automatikus tesztbeküldés.');
    form.set('authors', 'Teszt Szerző, Társszerző');
    form.set('keywords', 'teszt');
    form.set('academic_field', 'Informatika');
    form.set('paper_language', 'hu');
    form.set('doi_choice', 'has');
    form.set('doi', '10.0000/test.flow');
    form.set('references_text', 'Example cited work.');
    form.set('ack_privacy', '1');
    form.set('consent_screening', '1');
    form.set('consent_publication', '1');
    form.set('consent_training', '1');
    form.set('consent_recheck', '1');
    form.set('consent_deposit', '1');
    form.set('coauthors_agreed', '1');
    form.set('paper', new Blob([pdf], { type: 'application/pdf' }), 'test.pdf');

    const submit = await request(jar, '/submit', { method: 'POST', body: form });
    assert.equal(submit.status, 302);

    const papers = await query(`SELECT * FROM papers WHERE title = :title`, { title: paperTitle });
    assert.equal(papers.length, 1);
    const paper = papers[0];
    const consents = await query(`SELECT * FROM consent_records WHERE paper_id = :id`, { id: paper.id });
    assert.equal(consents[0].consent_ai_training, 1);
    assert.ok(consents[0].created_at);

    const hidden = await request(null, `/papers/${paper.public_id}`);
    assert.equal(hidden.status, 404);

    const jobsRes = await fetch(`${base}/api/screening/jobs`, {
      headers: { authorization: `Bearer ${config.screeningApiToken}` },
    });
    const jobsBody = await jobsRes.json();
    const job = jobsBody.jobs.find((item) => item.paper_id === paper.id);
    assert.ok(job);

    async function postModel(name, scores) {
      const res = await fetch(`${base}/api/screening/jobs/${job.id}/models`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.screeningApiToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model_name: name,
          model_channel: 'direct',
          ...scores,
          findings: { citations: [{ status: 'unchecked', reason: 'no permitted copy' }] },
        }),
      });
      assert.equal(res.status, 200);
      return res.json();
    }

    await postModel('model-a', { citation_accuracy: 8, originality: 7, methodology: 8 });
    const afterTwo = await postModel('model-b', { citation_accuracy: 8, originality: 7, methodology: 9 });
    assert.equal(afterTwo.job.status, 'completed');

    const review = await request(jar, `/account/papers/${paper.id}`);
    const reviewHtml = await review.text();
    assert.match(reviewHtml, /8\.5|7\.83|8/);
    const publishCsrf = (reviewHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const publish = await request(jar, `/account/papers/${paper.id}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: publishCsrf }),
    });
    assert.equal(publish.status, 302);

    const publicPage = await request(null, `/papers/${paper.public_id}`);
    const publicHtml = await publicPage.text();
    assert.equal(publicPage.status, 200);
    assert.match(publicHtml, /CC BY 4.0/);
    assert.match(publicHtml, /10.0000\/test.flow/);
    assert.match(publicHtml, /BibTeX/);

    const download = await request(null, `/papers/${paper.public_id}/download`);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'application/pdf');

    const bib = await request(null, `/papers/${paper.public_id}/cite/bibtex`);
    assert.match(await bib.text(), /@unpublished/);
    const ris = await request(null, `/papers/${paper.public_id}/cite/ris`);
    assert.match(await ris.text(), /TY  - UNPB/);
    const endnote = await request(null, `/papers/${paper.public_id}/cite/endnote`);
    assert.match(await endnote.text(), /%T /);

    const withdrawPage = await request(jar, `/account/papers/${paper.id}`);
    const withdrawHtml = await withdrawPage.text();
    const withdrawCsrf = (withdrawHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const withdraw = await request(jar, `/account/papers/${paper.id}/withdraw`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: withdrawCsrf }),
    });
    assert.equal(withdraw.status, 302);
    const gone = await request(null, `/papers/${paper.public_id}/download`);
    assert.equal(gone.status, 404);
    const notice = await request(null, `/withdrawn/${paper.public_id}`);
    assert.equal(notice.status, 200);

    const deletePage = await request(jar, '/account/delete');
    const deleteHtml = await deletePage.text();
    const deleteCsrf = (deleteHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const deleted = await request(jar, '/account/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: deleteCsrf, published_choice: 'keep' }),
    });
    assert.equal(deleted.status, 302);
  });

  it('asks a third model when the first two disagree, then refers to the owner if needed', async () => {
    const jar = cookieJar();
    const email = `disagree-${Date.now()}@example.invalid`;
    await request(jar, '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ display_name: 'Eltérés', email, password: 'long-enough-password', ack_privacy: '1' }),
    });
    const mail = await query(`SELECT * FROM preview_emails WHERE to_email = :email ORDER BY id DESC`, { email });
    const token = mail[0].body_text.match(/token=([a-f0-9]+)/)[1];
    await request(jar, `/verify?token=${token}`);
    await request(jar, '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password: 'long-enough-password' }),
    });
    const submitHtml = await (await request(jar, '/submit')).text();
    const csrfToken = (submitHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const form = new FormData();
    form.set('_csrf', csrfToken);
    const paperTitle = `Eltérő modellpontszámok ${Date.now()}`;
    form.set('title', paperTitle);
    form.set('abstract', 'Teszt');
    form.set('authors', 'Eltérés');
    form.set('doi_choice', 'none');
    form.set('consent_zenodo', '1');
    form.set('ack_privacy', '1');
    form.set('consent_screening', '1');
    form.set('consent_publication', '1');
    form.set('consent_training', '1');
    form.set('consent_recheck', '1');
    form.set('consent_deposit', '1');
    form.set('coauthors_agreed', '1');
    form.set('paper', new Blob([minimalPdf('x', 'y')], { type: 'application/pdf' }), 'x.pdf');
    await request(jar, '/submit', { method: 'POST', body: form });
    const papers = await query(`SELECT * FROM papers WHERE title = :title`, { title: paperTitle });
    const jobs = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id`, { id: papers[0].id });
    const jobId = jobs[0].id;
    async function postModel(name, scores) {
      return fetch(`${base}/api/screening/jobs/${jobId}/models`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.screeningApiToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ model_name: name, ...scores, findings: {} }),
      }).then((res) => res.json());
    }
    await postModel('model-a', { citation_accuracy: 9, originality: 9, methodology: 9 });
    const second = await postModel('model-b', { citation_accuracy: 4, originality: 4, methodology: 4 });
    assert.equal(second.job.status, 'awaiting_third_model');
    const third = await postModel('model-c', { citation_accuracy: 5, originality: 8, methodology: 6 });
    assert.equal(third.job.status, 'referred_to_owner');
  });

  it('includes Agentation only in preview mode', () => {
    const previewHtml = layout({
      locale: 'hu',
      title: 'x',
      user: null,
      config: { previewMode: true, controllerName: 'DENTAL-PANNONIA Zrt.', privacyContact: 'repozitorium@jovogazdasag.eu' },
      csrf: '',
      body: '',
      flash: '',
    });
    const productionHtml = layout({
      locale: 'hu',
      title: 'x',
      user: null,
      config: { previewMode: false, controllerName: 'DENTAL-PANNONIA Zrt.', privacyContact: 'repozitorium@jovogazdasag.eu' },
      csrf: '',
      body: '',
      flash: '',
    });
    assert.match(previewHtml, /agentation\.js/);
    assert.doesNotMatch(productionHtml, /agentation/);
  });
});
