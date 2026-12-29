'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { closePool, query } = require('../src/db');
const { loadConfig } = require('../src/config');
const { minimalPdf } = require('../scripts/pdf');
const { isValidDoi, readDoiDeclaration } = require('../src/doi-declaration');
const { mintDoiForPaper } = require('../src/zenodo');
const { createStorage } = require('../src/storage');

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

function createZenodoMock({ failPublishOnce = false } = {}) {
  const depositions = new Map();
  const calls = [];
  let nextId = 7000;
  let publishFailures = failPublishOnce ? 1 : 0;

  function json(status, data) {
    return {
      ok: status >= 200 && status < 300,
      status,
      async text() {
        return data == null ? '' : JSON.stringify(data);
      },
    };
  }

  async function fetchImpl(url, options = {}) {
    const method = options.method || 'GET';
    calls.push({ url: String(url), method, body: options.body || null });
    const parsed = new URL(url, 'https://zenodo.test');
    const path = parsed.pathname;

    if (method === 'POST' && path === '/api/deposit/depositions') {
      const id = nextId;
      nextId += 1;
      const deposition = {
        id,
        submitted: false,
        state: 'inprogress',
        files: [],
        metadata: {},
        links: {
          bucket: `https://zenodo.test/api/files/bucket-${id}`,
          publish: `https://zenodo.test/api/deposit/depositions/${id}/actions/publish`,
        },
      };
      depositions.set(id, deposition);
      return json(201, deposition);
    }

    const depositionMatch = path.match(/^\/api\/deposit\/depositions\/(\d+)$/);
    if (depositionMatch) {
      const deposition = depositions.get(Number(depositionMatch[1]));
      if (!deposition) return json(404, { message: 'missing' });
      if (method === 'GET') return json(200, deposition);
      if (method === 'PUT') {
        const payload = JSON.parse(options.body || '{}');
        deposition.metadata = payload.metadata || {};
        deposition.title = deposition.metadata.title || '';
        return json(200, deposition);
      }
      if (method === 'DELETE') {
        depositions.delete(deposition.id);
        return json(204, null);
      }
    }

    const publishMatch = path.match(/^\/api\/deposit\/depositions\/(\d+)\/actions\/publish$/);
    if (method === 'POST' && publishMatch) {
      if (publishFailures > 0) {
        publishFailures -= 1;
        return json(500, { message: 'temporary' });
      }
      const deposition = depositions.get(Number(publishMatch[1]));
      deposition.submitted = true;
      deposition.state = 'done';
      deposition.doi = deposition.doi || `10.5281/zenodo.${deposition.id}`;
      deposition.record_id = deposition.id;
      deposition.metadata = { ...(deposition.metadata || {}), doi: deposition.doi };
      return json(202, deposition);
    }

    const editMatch = path.match(/^\/api\/deposit\/depositions\/(\d+)\/actions\/edit$/);
    if (method === 'POST' && editMatch) {
      const deposition = depositions.get(Number(editMatch[1]));
      deposition.state = 'inprogress';
      return json(201, deposition);
    }

    const fileMatch = path.match(/^\/api\/files\/bucket-(\d+)\/(.+)$/);
    if (method === 'PUT' && fileMatch) {
      const deposition = depositions.get(Number(fileMatch[1]));
      deposition.files = [{ filename: decodeURIComponent(fileMatch[2]) }];
      return json(200, { key: fileMatch[2] });
    }

    return json(404, { message: `unhandled ${method} ${path}` });
  }

  return { fetchImpl, calls, depositions };
}

describe('DOI declaration, Zenodo minting, and withdrawal notices', () => {
  let server;
  let base;
  let config;
  let mock;

  before(async () => {
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    process.env.ZENODO_TOKEN = 'test-zenodo-token';
    process.env.ZENODO_BASE_URL = 'https://zenodo.test';
    process.env.ZENODO_RETRY_DELAY_MS = '0';
    mock = createZenodoMock();
    config = loadConfig();
    const created = await createApp({ config, zenodoFetch: mock.fetchImpl, skipBackgroundJobs: true });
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

  async function registerAndLogin(prefix) {
    const jar = cookieJar();
    const email = `${prefix}-${Date.now()}@example.invalid`;
    await request(jar, '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        display_name: 'DOI Szerző',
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
    await query(`UPDATE users SET orcid = '0000-0001-2345-6789' WHERE email = :email`, { email });
    return { jar, email };
  }

  async function submitPaper(jar, title, extra = {}) {
    const submitHtml = await (await request(jar, '/submit')).text();
    const csrfToken = (submitHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const form = new FormData();
    form.set('_csrf', csrfToken);
    form.set('title', title);
    form.set('abstract', extra.abstract || 'Zenodo test abstract.');
    form.set('authors', 'DOI Szerző');
    form.set('keywords', 'zenodo, doi');
    form.set('academic_field', 'Informatika');
    form.set('paper_language', 'hu');
    form.set('references_text', 'Example cited work.');
    form.set('ack_privacy', '1');
    form.set('consent_screening', '1');
    form.set('consent_publication', '1');
    form.set('consent_training', '1');
    form.set('consent_recheck', '1');
    form.set('consent_deposit', '1');
    form.set('coauthors_agreed', '1');
    if (extra.openalex) form.set('consent_openalex', '1');
    if (extra.doiChoice) form.set('doi_choice', extra.doiChoice);
    if (extra.doi) form.set('doi', extra.doi);
    if (extra.zenodo) form.set('consent_zenodo', '1');
    form.set('paper', new Blob([minimalPdf(title, 'body')], { type: 'application/pdf' }), 'paper.pdf');
    return request(jar, '/submit', { method: 'POST', body: form });
  }

  async function publishPaper(jar, paper) {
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
          findings: { summary_hu: 'Összefoglaló', summary_en: 'Summary' },
        }),
      });
      assert.equal(res.status, 200);
    }
    const reviewHtml = await (await request(jar, `/account/papers/${paper.id}`)).text();
    const csrf = (reviewHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const published = await request(jar, `/account/papers/${paper.id}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf }),
    });
    assert.equal(published.status, 302);
    return (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
  }

  it('validates DOI strings and declaration combinations', () => {
    assert.equal(isValidDoi('10.1234/example'), true);
    assert.equal(isValidDoi('https://doi.org/10.1234/example'), true);
    assert.equal(isValidDoi('not-a-doi'), false);
    assert.equal(readDoiDeclaration({}, 'en').error, 'doiDeclarationRequired');
    assert.equal(readDoiDeclaration({ doi_choice: 'has', doi: 'bad' }, 'en').error, 'doiInvalid');
    assert.equal(readDoiDeclaration({ doi_choice: 'none' }, 'hu').error, 'zenodoConsentRequired');
    const accepted = readDoiDeclaration({ doi_choice: 'none', consent_zenodo: '1' }, 'en');
    assert.equal(accepted.ok, true);
    assert.equal(accepted.choice, 'no_doi');
  });

  it('requires a DOI declaration on submit and refuses no-DOI without Zenodo consent', async () => {
    const author = await registerAndLogin('doi-required');
    const missing = await submitPaper(author.jar, `Missing DOI declaration ${Date.now()}`);
    assert.equal(missing.status, 302);
    assert.equal(missing.headers.get('location'), '/submit');

    const noConsent = await submitPaper(author.jar, `No Zenodo consent ${Date.now()}`, { doiChoice: 'none' });
    assert.equal(noConsent.status, 302);
    assert.equal(noConsent.headers.get('location'), '/submit');

    const badDoi = await submitPaper(author.jar, `Bad DOI ${Date.now()}`, { doiChoice: 'has', doi: 'not-a-doi' });
    assert.equal(badDoi.status, 302);
    assert.equal(badDoi.headers.get('location'), '/submit');
  });

  it('mints a Zenodo DOI after publication and exposes it everywhere existing DOIs appear', async () => {
    const author = await registerAndLogin('zenodo-mint');
    const title = `Zenodo mint ${Date.now()}`;
    const submitted = await submitPaper(author.jar, title, { doiChoice: 'none', zenodo: true, openalex: true });
    assert.equal(submitted.status, 302);
    const papers = await query(`SELECT * FROM papers WHERE title = :title`, { title });
    assert.equal(papers[0].doi_declaration, 'no_doi');
    assert.equal(papers[0].zenodo_consent, 1);
    const consents = await query(`SELECT * FROM consent_records WHERE paper_id = :id AND record_type = 'submission'`, {
      id: papers[0].id,
    });
    assert.equal(consents[0].consent_zenodo, 1);
    assert.equal(consents[0].doi_declaration, 'no_doi');

    const published = await publishPaper(author.jar, papers[0]);
    assert.match(published.doi, /^10\.5281\/zenodo\./);
    assert.equal(published.zenodo_status, 'published');
    assert.ok(published.zenodo_record_id);

    const publicHtml = await (await request(null, `/papers/${published.public_id}`)).text();
    assert.match(publicHtml, new RegExp(published.doi.replace(/\./g, '\\.')));
    assert.match(publicHtml, /citation_doi/);
    const bib = await (await request(null, `/papers/${published.public_id}/cite/bibtex`)).text();
    assert.match(bib, new RegExp(published.doi.replace(/\./g, '\\.')));
    const oai = await (
      await request(null, `/oai?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:repozitorium.hu:${published.public_id}`)
    ).text();
    assert.match(oai, new RegExp(`info:doi/${published.doi.replace(/\./g, '\\.')}`));

    const creates = mock.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/api/deposit/depositions'));
    const before = creates.length;
    const storage = createStorage(config);
    const again = await mintDoiForPaper(config, storage, published, { fetch: mock.fetchImpl });
    assert.equal(again.skipped, true);
    const createsAfter = mock.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/api/deposit/depositions'));
    assert.equal(createsAfter.length, before);

    const metadataPuts = mock.calls.filter((call) => call.method === 'PUT' && /\/api\/deposit\/depositions\/\d+$/.test(call.url));
    const lastMeta = JSON.parse(metadataPuts[metadataPuts.length - 1].body);
    assert.equal(lastMeta.metadata.license, 'cc-by-4.0');
    assert.equal(lastMeta.metadata.upload_type, 'publication');
    assert.equal(lastMeta.metadata.creators[0].orcid, '0000-0001-2345-6789');
    assert.equal(lastMeta.metadata.related_identifiers[0].identifier.endsWith(`/papers/${published.public_id}`), true);
  });

  it('does not mint when the author declared an existing DOI', async () => {
    const author = await registerAndLogin('existing-doi');
    const title = `Existing DOI ${Date.now()}`;
    await submitPaper(author.jar, title, { doiChoice: 'has', doi: '10.1234/existing.paper' });
    const paper = (await query(`SELECT * FROM papers WHERE title = :title`, { title }))[0];
    const createsBefore = mock.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/api/deposit/depositions')).length;
    const published = await publishPaper(author.jar, paper);
    assert.equal(published.doi, '10.1234/existing.paper');
    const createsAfter = mock.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/api/deposit/depositions')).length;
    assert.equal(createsAfter, createsBefore);
  });

  it('records a failed mint for monitoring and retries without minting twice', async () => {
    const failing = createZenodoMock({ failPublishOnce: true });
    const retryConfig = { ...config, zenodo: { ...config.zenodo, retryDelayMs: 0, attempts: 1 } };
    const author = await registerAndLogin('zenodo-fail');
    const title = `Zenodo fail ${Date.now()}`;
    await submitPaper(author.jar, title, { doiChoice: 'none', zenodo: true });
    const paper = (await query(`SELECT * FROM papers WHERE title = :title`, { title }))[0];
    const jobs = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id`, { id: paper.id });
    for (const name of ['model-a', 'model-b']) {
      await fetch(`${base}/api/screening/jobs/${jobs[0].id}/models`, {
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
          findings: {},
        }),
      });
    }
    const storage = createStorage(config);
    const screened = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
    await storage.move(screened.storage_folder, 'published', screened.storage_key);
    await query(
      `UPDATE papers SET status = 'published', storage_folder = 'published', published_at = NOW(), zenodo_status = 'pending' WHERE id = :id`,
      { id: paper.id }
    );
    const published = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
    const failed = await mintDoiForPaper(retryConfig, storage, published, { fetch: failing.fetchImpl });
    assert.equal(failed.failed, true);
    const afterFail = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
    assert.equal(afterFail.zenodo_status, 'failed');
    assert.equal(afterFail.doi, '');

    const status = await fetch(`${base}/api/screening/repository-status`, {
      headers: { authorization: `Bearer ${config.screeningApiToken}` },
    });
    const body = await status.json();
    assert.ok(body.zenodo.some((row) => row.id === paper.id && row.zenodo_status === 'failed'));

    const operator = await request(null, `/operator?token=${config.operatorApiToken}`);
    assert.match(await operator.text(), /Sikertelen Zenodo DOI-regisztrációk|Failed Zenodo DOI registrations/);

    const retried = await mintDoiForPaper(retryConfig, storage, afterFail, { fetch: failing.fetchImpl });
    assert.equal(retried.minted, true);
    const afterRetry = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
    assert.match(afterRetry.doi, /^10\.5281\/zenodo\./);
    const creates = failing.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/api/deposit/depositions'));
    assert.equal(creates.length, 1);
  });

  it('notifies OAI and Zenodo when a published paper is withdrawn', async () => {
    const author = await registerAndLogin('withdraw-notify');
    const title = `Withdraw notify ${Date.now()}`;
    await submitPaper(author.jar, title, { doiChoice: 'none', zenodo: true, openalex: true });
    const paper = (await query(`SELECT * FROM papers WHERE title = :title`, { title }))[0];
    const published = await publishPaper(author.jar, paper);
    const accountHtml = await (await request(author.jar, `/account/papers/${published.id}`)).text();
    const csrf = (accountHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const withdrawn = await request(author.jar, `/account/papers/${published.id}/withdraw`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf }),
    });
    assert.equal(withdrawn.status, 302);

    const oai = await (
      await request(null, `/oai?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:repozitorium.hu:${published.public_id}`)
    ).text();
    assert.match(oai, /status="deleted"/);

    const notes = await query(
      `SELECT * FROM repository_notifications WHERE paper_public_id = :id ORDER BY id`,
      { id: published.public_id }
    );
    assert.equal(notes.some((row) => row.repository === 'oai' && row.status === 'ok'), true);
    assert.equal(notes.some((row) => row.repository === 'zenodo' && row.status === 'ok'), true);

    const edits = mock.calls.filter((call) => call.method === 'POST' && /actions\/edit$/.test(call.url));
    assert.ok(edits.length >= 1);
    const metadataPuts = mock.calls.filter((call) => call.method === 'PUT' && /\/api\/deposit\/depositions\/\d+$/.test(call.url));
    const withdrawnMeta = JSON.parse(metadataPuts[metadataPuts.length - 1].body);
    assert.match(withdrawnMeta.metadata.title, /^\[WITHDRAWN\]/);
    assert.match(withdrawnMeta.metadata.notes, /withdrawn/i);
    assert.equal(
      withdrawnMeta.metadata.related_identifiers.some((item) => String(item.identifier).includes(`/withdrawn/${published.public_id}`)),
      true
    );
  });
});
