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

describe('OpenAlex, public analysis, homepage, and OAI', () => {
  let server;
  let base;
  let config;

  before(async () => {
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    config = loadConfig();
    const created = await createApp({
      config,
      safeFetch: {
        async fetchUrl() {
          return { status: 404, buffer: Buffer.from('{}'), headers: {} };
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
  });

  async function request(jar, pathName, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (jar) headers.cookie = jar.header();
    const res = await fetch(`${base}${pathName}`, { ...options, headers, redirect: 'manual' });
    if (jar) jar.store(res);
    return res;
  }

  async function registerAndLogin(prefix) {
    const jar = cookieJar();
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.invalid`;
    await request(jar, '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        display_name: prefix,
        email,
        password: 'long-enough-password',
        ack_privacy: '1',
      }),
    });
    const mail = await query(`SELECT * FROM preview_emails WHERE to_email = :email ORDER BY id DESC`, { email });
    const token = mail.find((row) => /token=/.test(row.body_text)).body_text.match(/token=([a-f0-9]+)/)[1];
    await request(jar, `/verify?token=${token}`);
    await request(jar, '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password: 'long-enough-password' }),
    });
    return { jar, email };
  }

  async function submitAndPublish(jar, title, extra = {}) {
    const submitHtml = await (await request(jar, '/submit')).text();
    const csrfToken = (submitHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const form = new FormData();
    form.set('_csrf', csrfToken);
    form.set('title', title);
    form.set('abstract', 'Improvement test abstract.');
    form.set('authors', 'Teszt Szerző');
    form.set('doi', extra.doi || '');
    form.set('doi_choice', extra.doi ? 'has' : 'none');
    if (!extra.doi) form.set('consent_zenodo', '1');
    form.set('source_url', extra.source_url || '');
    form.set('source_citation', extra.source_citation || '');
    form.set('references_text', 'Example cited work.');
    form.set('ack_privacy', '1');
    form.set('consent_screening', '1');
    form.set('consent_publication', '1');
    form.set('consent_training', '1');
    form.set('consent_recheck', '1');
    form.set('consent_deposit', '1');
    form.set('coauthors_agreed', '1');
    if (extra.openalex) form.set('consent_openalex', '1');
    form.set('paper', new Blob([minimalPdf(title, 'body')], { type: 'application/pdf' }), 'paper.pdf');
    const submitted = await request(jar, '/submit', { method: 'POST', body: form });
    assert.equal(submitted.status, 302);
    const papers = await query(`SELECT * FROM papers WHERE title = :title`, { title });
    const paper = papers[0];
    const jobs = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id`, { id: paper.id });
    const findings = {
      summary: 'Magyar nyilvános összefoglaló',
      summary_hu: 'Magyar nyilvános összefoglaló',
      summary_en: 'English public summary',
      originality_note: 'AUTHOR_ONLY_NOTE',
      concerns: ['AUTHOR_ONLY_CONCERN'],
    };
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
          findings,
        }),
      });
      assert.equal(res.status, 200);
    }
    const reviewHtml = await (await request(jar, `/account/papers/${paper.id}`)).text();
    const publishCsrf = (reviewHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const published = await request(jar, `/account/papers/${paper.id}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: publishCsrf }),
    });
    assert.equal(published.status, 302);
    return paper;
  }

  it('shows the process diagram on the homepage in Hungarian and English', async () => {
    const hu = await (await request(null, '/')).text();
    assert.match(hu, /Hogyan működik a repozitórium/);
    assert.match(hu, /Regisztráció és e-mail-ellenőrzés/);
    assert.match(hu, /Negyedéves újraellenőrzés/);
    assert.match(hu, /Uniós kötődésű Zenodón/);
    assert.match(hu, /CERN/);
    assert.match(hu, /class="process-note"/);
    assert.match(hu, /OAI-PMH-csatornájának aratása/);
    assert.match(hu, /OpenAlex-nyilatkozatot/);
    const en = await (await request(null, '/?lang=en')).text();
    assert.match(en, /How the repository works/);
    assert.match(en, /Registration and email verification/);
    assert.match(en, /EU-linked Zenodo/);
    assert.match(en, /OpenAIRE/);
    assert.match(en, /class="process-note"/);
    assert.match(en, /OAI-PMH feed/);
    assert.match(en, /OpenAlex declaration/);
  });

  it('keeps analysis private by default, lets the owner publish and hide it, and rejects a non-owner', async () => {
    const author = await registerAndLogin('analysis-owner');
    const paper = await submitAndPublish(author.jar, `Elemzés kapcsoló ${Date.now()}`);
    const publicHtml = await (await request(null, `/papers/${paper.public_id}`)).text();
    assert.doesNotMatch(publicHtml, /AUTHOR_ONLY_NOTE/);
    assert.doesNotMatch(publicHtml, /AUTHOR_ONLY_CONCERN/);
    assert.match(publicHtml, /Magyar nyilvános összefoglaló/);
    const publicEn = await (await request(null, `/papers/${paper.public_id}?lang=en`)).text();
    assert.match(publicEn, /English public summary/);

    const accountHtml = await (await request(author.jar, `/account/papers/${paper.id}`)).text();
    assert.match(accountHtml, /Részletes elemzés nyilvánossá tétele/);
    const confirm = await request(author.jar, `/account/papers/${paper.id}/analysis-public?action=publish`);
    assert.equal(confirm.status, 200);
    assert.match(await confirm.text(), /Megerősítem a nyilvánossá tételt/);
    const csrf = (accountHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const toggled = await request(author.jar, `/account/papers/${paper.id}/analysis-public`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, analysis_public: '1' }),
    });
    assert.equal(toggled.status, 302);
    const shown = await (await request(null, `/papers/${paper.public_id}`)).text();
    assert.match(shown, /AUTHOR_ONLY_NOTE/);
    assert.match(shown, /A szerző úgy döntött, hogy a részletes elemzést nyilvánossá teszi/);

    const hiddenPost = await request(author.jar, `/account/papers/${paper.id}/analysis-public`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, analysis_public: '0' }),
    });
    assert.equal(hiddenPost.status, 302);
    const hidden = await (await request(null, `/papers/${paper.public_id}`)).text();
    assert.doesNotMatch(hidden, /AUTHOR_ONLY_NOTE/);

    const other = await registerAndLogin('analysis-other');
    const otherAccount = await (await request(other.jar, '/account')).text();
    const otherCsrf = (otherAccount.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const stolen = await request(other.jar, `/account/papers/${paper.id}/analysis-public`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: otherCsrf, analysis_public: '1' }),
    });
    assert.equal(stolen.status, 404);
  });

  it('harvests only declared papers over OAI-PMH and marks withdrawal as deleted', async () => {
    const author = await registerAndLogin('oai-author');
    const declared = await submitAndPublish(author.jar, `OAI declared ${Date.now()}`, { openalex: true, doi: '10.0000/oai.declared' });
    const undeclared = await submitAndPublish(author.jar, `OAI private ${Date.now()}`);
    const identify = await (await request(null, '/oai?verb=Identify')).text();
    assert.match(identify, /<repositoryName>repozitorium.hu<\/repositoryName>/);
    assert.match(identify, /repozitorium@jovogazdasag.eu/);
    assert.match(identify, /deletedRecord>persistent/);
    const list = await (await request(null, '/oai?verb=ListIdentifiers&metadataPrefix=oai_dc')).text();
    assert.match(list, new RegExp(`oai:repozitorium.hu:${declared.public_id}`));
    assert.doesNotMatch(list, new RegExp(`oai:repozitorium.hu:${undeclared.public_id}`));
    const record = await (await request(null, `/oai?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:repozitorium.hu:${declared.public_id}`)).text();
    assert.match(record, /oai_dc:dc/);
    assert.doesNotMatch(record, /AUTHOR_ONLY_NOTE/);

    const accountHtml = await (await request(author.jar, `/account/papers/${declared.id}`)).text();
    const csrf = (accountHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    await request(author.jar, `/account/papers/${declared.id}/withdraw`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf }),
    });
    const deleted = await (await request(null, `/oai?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:repozitorium.hu:${declared.public_id}`)).text();
    assert.match(deleted, /status="deleted"/);
  });

  it('includes the original publication in the suggested citation on the public page', async () => {
    const author = await registerAndLogin('cite-author');
    const paper = await submitAndPublish(author.jar, `Citation paper ${Date.now()}`, {
      source_url: 'https://plwp.eu/legfrissebb/310-2026-06',
      source_citation: 'Szilágyi, Pázmány Law Working Papers 2026/06',
    });
    const html = await (await request(null, `/papers/${paper.public_id}`)).text();
    assert.match(html, /Szilágyi, Pázmány Law Working Papers 2026\/06/);
    assert.match(html, /Elérhető: repozitorium.hu:/);
    assert.match(html, /citation_title/);
    assert.match(html, /citation_pdf_url/);
  });
});
