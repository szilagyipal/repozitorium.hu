'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { closePool, query } = require('../src/db');
const { loadConfig } = require('../src/config');
const { minimalPdf } = require('../scripts/pdf');
const { parseHtmlPublication, extractDoi, normalizeInputUrl } = require('../src/import-publications');
const { SafeFetchError } = require('../src/safe-fetch');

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

describe('publication import', () => {
  let server;
  let base;
  const pdf = minimalPdf('Imported paper', 'Body');

  const pages = {
    'https://papers.example/one': {
      contentType: 'text/html',
      body: `<html><head>
        <meta name="citation_title" content="Imported paper">
        <meta name="citation_author" content="Ada Author">
        <meta name="citation_abstract" content="An imported abstract.">
        <meta name="citation_publication_date" content="2024/05/01">
        <meta name="citation_doi" content="10.1000/import.one">
        <meta name="citation_keywords" content="import, metadata">
        <meta name="citation_pdf_url" content="https://papers.example/one.pdf">
      </head><body>Paper</body></html>`,
    },
    'https://papers.example/one.pdf': {
      contentType: 'application/pdf',
      body: pdf,
    },
    'https://profile.example/list': {
      contentType: 'text/html',
      body: `<html><body>
        <a href="https://doi.org/10.1000/import.one">First paper</a>
        <a href="https://papers.example/two.pdf">Second paper PDF</a>
      </body></html>`,
    },
    'https://papers.example/two.pdf': {
      contentType: 'application/pdf',
      body: pdf,
    },
    'https://doi.org/10.1000/import.one': {
      contentType: 'text/html',
      body: '<html><head><meta name="citation_title" content="Imported paper"></head></html>',
    },
    'https://api.crossref.org/works/10.1000%2Fimport.one': {
      contentType: 'application/json',
      body: JSON.stringify({
        message: {
          title: ['Imported paper'],
          author: [{ given: 'Ada', family: 'Author' }],
          DOI: '10.1000/import.one',
          issued: { 'date-parts': [[2024]] },
          URL: 'https://papers.example/one',
        },
      }),
    },
  };

  const safeFetch = {
    maxPdfBytes: 25 * 1024 * 1024,
    maxHtmlBytes: 2 * 1024 * 1024,
    async fetchUrl(url) {
      if (String(url).includes('127.0.0.1') || String(url).includes('169.254.169.254')) {
        throw new SafeFetchError('blocked_address', 'The address is not allowed');
      }
      const page = pages[url];
      if (!page) {
        return { status: 404, headers: {}, buffer: Buffer.from('missing'), contentType: 'text/plain', finalUrl: url };
      }
      const buffer = Buffer.isBuffer(page.body) ? page.body : Buffer.from(page.body);
      return {
        status: 200,
        headers: { 'content-type': page.contentType },
        buffer,
        contentType: page.contentType,
        finalUrl: url,
      };
    },
  };

  before(async () => {
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    const config = loadConfig();
    const created = await createApp({ config, safeFetch });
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

  async function registerAuthor() {
    const jar = cookieJar();
    const email = `import-${Date.now()}@example.invalid`;
    await request(jar, '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        display_name: 'Import Szerző',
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

  it('parses Highwire metadata and normalizes bare DOIs', () => {
    const parsed = parseHtmlPublication(pages['https://papers.example/one'].body, 'https://papers.example/one');
    assert.equal(parsed.title, 'Imported paper');
    assert.deepEqual(parsed.authors, ['Ada Author']);
    assert.equal(parsed.doi, '10.1000/import.one');
    assert.equal(extractDoi('https://doi.org/10.1000/import.one'), '10.1000/import.one');
    assert.equal(normalizeInputUrl('10.1000/import.one'), 'https://doi.org/10.1000/import.one');
  });

  it('imports a landing page as an unpublished draft and does not queue screening', async () => {
    const author = await registerAuthor();
    const importPage = await request(author.jar, '/submit/import');
    const importHtml = await importPage.text();
    assert.match(importHtml, /Importálás linkről/);
    const csrf = (importHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const started = await request(author.jar, '/submit/import', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, source_url: 'https://papers.example/one' }),
    });
    assert.equal(started.status, 302);
    const location = started.headers.get('location');
    const chooseHtml = await (await request(author.jar, location)).text();
    const chooseCsrf = (chooseHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const saved = await request(author.jar, location, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: chooseCsrf, selected: '0' }),
    });
    assert.equal(saved.status, 302);
    const papers = await query(`SELECT * FROM papers WHERE title = 'Imported paper' AND status = 'draft' ORDER BY id DESC`);
    assert.ok(papers[0]);
    assert.equal(papers[0].doi, '10.1000/import.one');
    const jobs = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id`, { id: papers[0].id });
    assert.equal(jobs.length, 0);
    const publicPage = await request(null, `/papers/${papers[0].public_id}`);
    assert.equal(publicPage.status, 404);
  });

  it('discovers multiple publications from a listing page', async () => {
    const author = await registerAuthor();
    const importHtml = await (await request(author.jar, '/submit/import')).text();
    const csrf = (importHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const started = await request(author.jar, '/submit/import', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, source_url: 'https://profile.example/list' }),
    });
    const chooseHtml = await (await request(author.jar, started.headers.get('location'))).text();
    assert.match(chooseHtml, /First paper/);
    assert.match(chooseHtml, /Second paper PDF/);
  });

  it('refuses blocked import URLs', async () => {
    const author = await registerAuthor();
    const importHtml = await (await request(author.jar, '/submit/import')).text();
    const csrf = (importHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const blocked = await request(author.jar, '/submit/import', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, source_url: 'http://127.0.0.1/secret' }),
    });
    assert.equal(blocked.status, 302);
    const again = await (await request(author.jar, '/submit/import')).text();
    assert.match(again, /nem engedélyezett|not allowed/);
  });
});
