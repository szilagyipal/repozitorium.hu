'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { closePool, query } = require('../src/db');
const { loadConfig } = require('../src/config');
const { minimalPdf } = require('../scripts/pdf');
const {
  parseHtmlPublication,
  extractDoi,
  extractSsrnId,
  normalizeInputUrl,
  discoverPublications,
  extractExplicitCitation,
  reconstructCitation,
  safeHttpUrl,
  optionalHttpUrl,
  stripScholarlyAbstract,
} = require('../src/import-publications');
const { hashPassword, nowSql, publicId } = require('../src/crypto-util');
const { createStorage } = require('../src/storage');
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
        <meta name="citation_journal_title" content="Journal of Examples">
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
          'container-title': ['Journal of Examples'],
          publisher: 'Example Press',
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
    assert.equal(parsed.sourceUrl, 'https://papers.example/one');
    assert.match(parsed.sourceCitation, /Ada Author/);
    assert.match(parsed.sourceCitation, /Journal of Examples/);
    assert.equal(extractDoi('https://doi.org/10.1000/import.one'), '10.1000/import.one');
    assert.equal(normalizeInputUrl('10.1000/import.one'), 'https://doi.org/10.1000/import.one');
    assert.equal(safeHttpUrl('javascript:alert(1)'), '');
    assert.equal(optionalHttpUrl('ftp://files.example/paper').ok, false);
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
    assert.match(chooseHtml, /Forrás link/);
    assert.match(chooseHtml, /href="https:\/\/papers.example\/one" target="_blank" rel="noopener noreferrer"/);
    assert.match(chooseHtml, /Pontos hivatkozás/);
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
    assert.equal(papers[0].source_url, 'https://papers.example/one');
    assert.match(papers[0].source_citation, /Ada Author/);
    const draftHtml = await (await request(author.jar, `/account/papers/${papers[0].id}`)).text();
    assert.match(draftHtml, /name="source_url"/);
    assert.match(draftHtml, /name="source_citation"/);
    assert.match(draftHtml, /https:\/\/papers.example\/one/);
    assert.match(draftHtml, /name="consent_deposit"/);
    assert.match(draftHtml, /name="doi_choice"/);
    assert.match(draftHtml, /10.1000\/import.one/);
    assert.match(draftHtml, /CC BY 4.0/);
    const jobs = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id`, { id: papers[0].id });
    assert.equal(jobs.length, 0);
    const publicPage = await request(null, `/papers/${papers[0].public_id}`);
    assert.equal(publicPage.status, 404);

    const draftCsrf = (draftHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const submitted = await request(author.jar, `/account/papers/${papers[0].id}/submit-draft`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        _csrf: draftCsrf,
        doi_choice: 'has',
        doi: '10.1000/import.one',
        ack_privacy: '1',
        consent_screening: '1',
        consent_publication: '1',
        consent_training: '1',
        consent_recheck: '1',
        consent_deposit: '1',
        coauthors_agreed: '1',
      }),
    });
    assert.equal(submitted.status, 302);
    const after = (await query(`SELECT * FROM papers WHERE id = :id`, { id: papers[0].id }))[0];
    assert.equal(after.status, 'submitted');
    assert.equal(after.doi, '10.1000/import.one');
    assert.equal(after.doi_declaration, 'has_doi');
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

const SSRN_DOI = '10.2139/ssrn.1920463';
const SSRN_SUBMITTED_URL = 'https://papers.ssrn.com/sol3/papers.cfm?abstract_id=1920463';
const SSRN_CROSSREF = {
  message: {
    title: ['How to Give a Meaningful Interpretation to the Efficiency Defence in European Competition Law?'],
    author: [{ given: 'Pál', family: 'Szilágyi' }],
    DOI: SSRN_DOI,
    issued: { 'date-parts': [[2011]] },
    URL: 'https://doi.org/10.2139/ssrn.1920463',
    'container-title': [],
    publisher: 'Elsevier BV',
    abstract:
      '<jats:p>The role of the efficiency defence in competition law.</jats:p><jats:p>This is a revised version of the previous working paper &amp; note.</jats:p>',
  },
};
const SSRN_OPENALEX = {
  title: 'How to Give a Meaningful Interpretation to the Efficiency Defence in European Competition Law?',
  display_name: 'How to Give a Meaningful Interpretation to the Efficiency Defence in European Competition Law?',
  publication_year: 2011,
  doi: 'https://doi.org/10.2139/ssrn.1920463',
  keywords: [{ display_name: 'efficiency defense' }, { display_name: 'merger control' }],
  best_oa_location: { pdf_url: null, source: { display_name: 'SSRN Electronic Journal' } },
  primary_location: { pdf_url: null, landing_page_url: 'https://doi.org/10.2139/ssrn.1920463' },
  authorships: [{ author: { display_name: 'Pál Szilágyi' } }],
};

function scholarlyFetcher(options = {}) {
  const seen = [];
  return {
    seen,
    maxPdfBytes: 25 * 1024 * 1024,
    maxHtmlBytes: 2 * 1024 * 1024,
    async fetchUrl(url, fetchOptions = {}) {
      seen.push({ url: String(url), headers: fetchOptions.headers || {} });
      if (String(url).includes('127.0.0.1') || String(url).includes('169.254.169.254')) {
        throw new SafeFetchError('blocked_address', 'The address is not allowed');
      }
      if (/papers\.ssrn\.com|ssrn\.com\/abstract=/i.test(url)) {
        return {
          status: 403,
          headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' },
          buffer: Buffer.from('<html><title>Just a moment...</title><div id="challenge-platform"></div></html>'),
          contentType: 'text/html',
          finalUrl: url,
        };
      }
      if (String(url).includes('api.crossref.org/works/10.2139')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          buffer: Buffer.from(JSON.stringify(SSRN_CROSSREF)),
          contentType: 'application/json',
          finalUrl: url,
        };
      }
      if (String(url).includes('api.openalex.org/works/')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          buffer: Buffer.from(JSON.stringify(SSRN_OPENALEX)),
          contentType: 'application/json',
          finalUrl: url,
        };
      }
      if (String(url).includes('publisher.example/blocked')) {
        return {
          status: 403,
          headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' },
          buffer: Buffer.from('<html><title>Just a moment...</title></html>'),
          contentType: 'text/html',
          finalUrl: url,
        };
      }
      if (String(url).includes('api.crossref.org/works/10.1000')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          buffer: Buffer.from(
            JSON.stringify({
              message: {
                title: ['Blocked publisher paper'],
                author: [{ given: 'Ada', family: 'Author' }],
                DOI: '10.1000/blocked.one',
                issued: { 'date-parts': [[2024]] },
                URL: 'https://publisher.example/blocked',
                abstract: '<jats:p>Recovered from Crossref.</jats:p>',
                'container-title': ['Journal of Examples'],
              },
            })
          ),
          contentType: 'application/json',
          finalUrl: url,
        };
      }
      if (options.pdfUrl && String(url) === options.pdfUrl) {
        return {
          status: 200,
          headers: { 'content-type': 'application/pdf' },
          buffer: minimalPdf('Open access paper', 'Body'),
          contentType: 'application/pdf',
          finalUrl: url,
        };
      }
      return {
        status: 404,
        headers: {},
        buffer: Buffer.from('missing'),
        contentType: 'text/plain',
        finalUrl: url,
      };
    },
  };
}

describe('SSRN and blocked DOI import fallback', () => {
  it('parses SSRN abstract URLs and DOI forms', () => {
    assert.equal(extractSsrnId('https://papers.ssrn.com/sol3/papers.cfm?abstract_id=1920463'), '1920463');
    assert.equal(extractSsrnId('https://papers.ssrn.com/sol3/papers.cfm?ABSTRACT_ID=1920463'), '1920463');
    assert.equal(extractSsrnId('https://papers.ssrn.com/sol3/papers.cfm?abstractid=1920463'), '1920463');
    assert.equal(extractSsrnId('https://ssrn.com/abstract=1920463'), '1920463');
    assert.equal(extractSsrnId('https://www.ssrn.com/abstract=1920463'), '1920463');
    assert.equal(extractSsrnId('https://doi.org/10.2139/ssrn.1920463'), '1920463');
    assert.equal(extractSsrnId('https://dx.doi.org/10.2139/ssrn.1920463'), '1920463');
    assert.equal(extractDoi('https://doi.org/10.2139/ssrn.1920463'), SSRN_DOI);
  });

  it('strips JATS tags from Crossref abstracts and keeps paragraph breaks', () => {
    assert.equal(
      stripScholarlyAbstract(
        '<jats:p>First paragraph.</jats:p><jats:p>Second <jats:italic>paragraph</jats:italic> &amp; more.</jats:p>'
      ),
      'First paragraph.\n\nSecond paragraph & more.'
    );
  });

  it('imports SSRN metadata from Crossref when the landing page returns a Cloudflare challenge', async () => {
    const fetcher = scholarlyFetcher();
    const result = await discoverPublications(SSRN_SUBMITTED_URL, fetcher);
    assert.equal(result.kind, 'single');
    assert.equal(result.candidates.length, 1);
    const candidate = result.candidates[0];
    assert.equal(
      candidate.title,
      'How to Give a Meaningful Interpretation to the Efficiency Defence in European Competition Law?'
    );
    assert.deepEqual(candidate.authors, ['Pál Szilágyi']);
    assert.equal(candidate.doi, SSRN_DOI);
    assert.equal(candidate.year, '2011');
    assert.equal(candidate.sourceUrl, SSRN_SUBMITTED_URL);
    assert.match(candidate.abstract, /efficiency defence/);
    assert.match(candidate.abstract, /revised version/);
    assert.doesNotMatch(candidate.abstract, /jats:/);
    assert.match(candidate.abstract, /\n\n/);
    assert.match(candidate.keywords, /efficiency defense/);
    assert.match(candidate.sourceCitation, /Pál Szilágyi/);
    assert.match(candidate.sourceCitation, /SSRN Electronic Journal/);
    assert.match(candidate.sourceCitation, /2011/);
    assert.match(candidate.sourceCitation, /https:\/\/doi.org\/10.2139\/ssrn.1920463/);
    assert.equal(candidate.pdfUrl, '');
    assert.equal(candidate.metadataOnly, true);
    assert.equal(candidate.blockedSource, true);
    const crossrefCall = fetcher.seen.find((item) => item.url.includes('api.crossref.org'));
    assert.ok(crossrefCall);
    assert.equal(crossrefCall.headers['user-agent'], 'repozitorium.hu/1.0 (mailto:repozitorium@jovogazdasag.eu)');
    assert.equal(
      fetcher.seen.some((item) => /papers\.ssrn\.com/i.test(item.url)),
      false
    );
  });

  it('imports the short SSRN abstract URL and the SSRN DOI URL', async () => {
    for (const url of [
      'https://ssrn.com/abstract=1920463',
      'https://www.ssrn.com/abstract=1920463',
      'https://doi.org/10.2139/ssrn.1920463',
      'https://dx.doi.org/10.2139/ssrn.1920463',
    ]) {
      const result = await discoverPublications(url, scholarlyFetcher());
      assert.equal(result.candidates[0].doi, SSRN_DOI);
      assert.equal(result.candidates[0].sourceUrl, url);
      assert.deepEqual(result.candidates[0].authors, ['Pál Szilágyi']);
    }
  });

  it('falls back to Crossref when a publisher URL with a DOI returns HTTP 403', async () => {
    const sourceUrl = 'https://publisher.example/blocked/10.1000/blocked.one';
    const result = await discoverPublications(sourceUrl, scholarlyFetcher());
    assert.equal(result.candidates[0].title, 'Blocked publisher paper');
    assert.deepEqual(result.candidates[0].authors, ['Ada Author']);
    assert.equal(result.candidates[0].doi, '10.1000/blocked.one');
    assert.equal(result.candidates[0].sourceUrl, sourceUrl);
    assert.equal(result.candidates[0].abstract, 'Recovered from Crossref.');
    assert.equal(result.candidates[0].metadataOnly, true);
  });
});

describe('SSRN metadata-only import form', () => {
  let server;
  let base;
  const fetcher = scholarlyFetcher();

  before(async () => {
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    const config = loadConfig();
    const created = await createApp({ config, safeFetch: fetcher });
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
    const email = `ssrn-${Date.now()}@example.invalid`;
    await request(jar, '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        display_name: 'SSRN Szerző',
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

  it('shows a Hungarian and English prompt to attach the PDF after a metadata-only SSRN import', async () => {
    const author = await registerAuthor();
    const importHtml = await (await request(author.jar, '/submit/import')).text();
    const csrf = (importHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const started = await request(author.jar, '/submit/import', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, source_url: SSRN_SUBMITTED_URL }),
    });
    assert.equal(started.status, 302);
    const chooseHu = await (await request(author.jar, started.headers.get('location'))).text();
    assert.match(chooseHu, /How to Give a Meaningful Interpretation to the Efficiency Defence/);
    assert.match(chooseHu, /Pál Szilágyi/);
    assert.match(chooseHu, /10\.2139\/ssrn\.1920463/);
    assert.match(chooseHu, /A bibliográfiai adatokat importáltuk a DOI-nyilvántartásból/);
    assert.match(chooseHu, /PDF-fájlt kézzel töltse fel/);
    const chooseEn = await (await request(author.jar, `${started.headers.get('location')}?lang=en`)).text();
    assert.match(chooseEn, /bibliographic data was imported from the DOI registry/);
    assert.match(chooseEn, /upload the PDF file manually/);
    const chooseCsrf = (chooseHu.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const saved = await request(author.jar, started.headers.get('location'), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: chooseCsrf, selected: '0' }),
    });
    assert.equal(saved.status, 302);
    const papers = await query(
      `SELECT * FROM papers WHERE doi = :doi AND status = 'draft' ORDER BY id DESC`,
      { doi: SSRN_DOI }
    );
    assert.ok(papers[0]);
    assert.equal(papers[0].source_url, SSRN_SUBMITTED_URL);
    assert.equal(papers[0].storage_key, '');
    assert.match(papers[0].source_citation, /SSRN Electronic Journal/);
    const draftHu = await (await request(author.jar, `/account/papers/${papers[0].id}?lang=hu`)).text();
    assert.match(draftHu, /A bibliográfiai adatokat importáltuk a DOI-nyilvántartásból/);
    assert.match(draftHu, /name="paper"/);
    const draftEn = await (await request(author.jar, `/account/papers/${papers[0].id}?lang=en`)).text();
    assert.match(draftEn, /upload the PDF file manually/);
  });
});


const PLWP_LANDING_HTML = `<!DOCTYPE html>
<html lang="hu-hu">
  <head>
    <meta name="author" content="Super User">
    <meta name="description" content="Pál Szilágyi asks whether a non-human corporation run by AI agents could be held liable for antitrust infringements under EU competition law: a quick take.">
    <title>Pál Szilágyi: The human factor in EU competition law: The liability of non-human companies for antitrust infringements – a quick take. Nr. 2026/6.</title>
  </head>
  <body>
    <article>
      <meta property="author" content="Super User">
      <meta property="datePublished" content="2026-06-14T16:17:03+00:00">
      <h1>Pál Szilágyi: The human factor in EU competition law: The liability of non-human companies for antitrust infringements – a quick take. Nr. 2026/6.</h1>
      <p><a href="/images/2026/PLWP-2026-06_Szilagyi.pdf">The original working paper is available for download here</a> or <a href="https://papers.ssrn.com/sol3/papers.cfm?abstract_id=6939178">at SSRN. (version 14 June 2026)</a></p>
      <p><a href="/images/2026/PLWP-2026-06_v2_Szilagyi.pdf">The updated version of the working paper is available for download here. (version 8 July 2026)</a></p>
      <h3>Suggested citation</h3>
      <p>Szilágyi, Pál: The human factor in EU competition law: The liability of non-human companies for antitrust infringements – a quick take. <em>Pázmány Law Working Papers</em> 2026/6. Budapest: Pázmány Péter Catholic University, 2026. <a href="https://plwp.eu/legfrissebb/310-2026-06">https://plwp.eu/legfrissebb/310-2026-06</a></p>
      <p>Download citation: <a href="/images/citations/2026/PLWP_2026-06_Szilagyi.ris">RIS</a> | <a href="/images/citations/2026/PLWP_2026-06_Szilagyi.enw">EndNote</a> | <a href="/images/citations/2026/PLWP_2026-06_Szilagyi.bib">BibTeX</a> | <a href="/images/citations/2026/PLWP_2026-06_Szilagyi.txt">TXT</a></p>
      <p>ISSN 2062-9648</p>
    </article>
  </body>
</html>`;

describe('plwp.eu working paper landing pages', () => {
  const pageUrl = 'https://plwp.eu/legfrissebb/310-2026-06';

  it('extracts a clean title, author, year, and the updated PDF', () => {
    const parsed = parseHtmlPublication(PLWP_LANDING_HTML, pageUrl);
    assert.equal(
      parsed.title,
      'The human factor in EU competition law: The liability of non-human companies for antitrust infringements – a quick take'
    );
    assert.deepEqual(parsed.authors, ['Pál Szilágyi']);
    assert.equal(parsed.year, '2026');
    assert.match(parsed.abstract, /non-human corporation/);
    assert.equal(parsed.pdfUrl, 'https://plwp.eu/images/2026/PLWP-2026-06_v2_Szilagyi.pdf');
    assert.equal(parsed.landingUrl, pageUrl);
    assert.equal(parsed.sourceUrl, pageUrl);
    assert.equal(
      parsed.sourceCitation,
      'Szilágyi, Pál: The human factor in EU competition law: The liability of non-human companies for antitrust infringements – a quick take. Pázmány Law Working Papers 2026/6. Budapest: Pázmány Péter Catholic University, 2026. https://plwp.eu/legfrissebb/310-2026-06'
    );
  });

  it('discovers one publication from a versioned working-paper landing page', async () => {
    const result = await discoverPublications(pageUrl, {
      maxPdfBytes: 25 * 1024 * 1024,
      async fetchUrl(url) {
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          buffer: Buffer.from(PLWP_LANDING_HTML),
          contentType: 'text/html',
          finalUrl: url,
        };
      },
    });
    assert.equal(result.kind, 'single');
    assert.equal(result.candidates.length, 1);
    assert.equal(result.candidates[0].authors[0], 'Pál Szilágyi');
    assert.equal(result.candidates[0].pdfUrl, 'https://plwp.eu/images/2026/PLWP-2026-06_v2_Szilagyi.pdf');
    assert.equal(result.candidates[0].sourceUrl, pageUrl);
    assert.match(result.candidates[0].sourceCitation, /Pázmány Law Working Papers 2026\/6/);
  });
});

describe('source citation extraction and reconstruction', () => {
  it('extracts explicit citations from Hungarian and English labels, cite blocks, meta tags, and JSON-LD', () => {
    assert.equal(
      extractExplicitCitation('<h3>Suggested citation</h3><p>Ada Author: Example paper. Journal 2024.</p>'),
      'Ada Author: Example paper. Journal 2024.'
    );
    assert.equal(
      extractExplicitCitation('<h2>How to cite</h2><p>Ada Author. Example paper. 2024.</p>'),
      'Ada Author. Example paper. 2024.'
    );
    assert.equal(
      extractExplicitCitation('<h3>Javasolt hivatkozás</h3><p>Kovács Anna: A pontos cím. Folyóirat 2020/1.</p>'),
      'Kovács Anna: A pontos cím. Folyóirat 2020/1.'
    );
    assert.equal(
      extractExplicitCitation('<p><strong>Hivatkozás:</strong> Kovács Anna: A pontos cím. Folyóirat 2020/1.</p>'),
      'Kovács Anna: A pontos cím. Folyóirat 2020/1.'
    );
    assert.equal(
      extractExplicitCitation('<cite>Ada Author: Example paper. Journal 2024.</cite>'),
      'Ada Author: Example paper. Journal 2024.'
    );
    assert.equal(
      extractExplicitCitation('<div class="citation">Ada Author: Example paper. Journal 2024.</div>'),
      'Ada Author: Example paper. Journal 2024.'
    );
    assert.equal(
      extractExplicitCitation('<meta name="dcterms.bibliographicCitation" content="Ada Author: Example paper. Journal 2024.">'),
      'Ada Author: Example paper. Journal 2024.'
    );
    assert.equal(
      extractExplicitCitation(
        '<script type="application/ld+json">{"@type":"ScholarlyArticle","citation":"Ada Author: Example paper. Journal 2024."}</script>'
      ),
      'Ada Author: Example paper. Journal 2024.'
    );
  });

  it('reconstructs a citation from citation_* tags and Crossref fields without inventing missing data', () => {
    const parsed = parseHtmlPublication(
      `<html><head>
        <meta name="citation_title" content="Screening notes">
        <meta name="citation_author" content="Ada Author">
        <meta name="citation_journal_title" content="Journal of Examples">
        <meta name="citation_volume" content="12">
        <meta name="citation_issue" content="3">
        <meta name="citation_publication_date" content="2024">
        <meta name="citation_doi" content="10.1000/example.notes">
      </head></html>`,
      'https://papers.example/notes'
    );
    assert.match(parsed.sourceCitation, /Ada Author: Screening notes/);
    assert.match(parsed.sourceCitation, /Journal of Examples 12\(3\)/);
    assert.match(parsed.sourceCitation, /https:\/\/doi.org\/10.1000\/example.notes/);

    const reconstructed = reconstructCitation({
      title: 'Imported paper',
      authors: ['Ada Author'],
      year: '2024',
      doi: '10.1000/import.one',
      container: 'Journal of Examples',
      sourceUrl: 'https://papers.example/one',
    });
    assert.match(reconstructed, /Ada Author: Imported paper/);
    assert.match(reconstructed, /Journal of Examples/);
    assert.match(reconstructed, /2024/);
    assert.match(reconstructed, /10.1000\/import.one/);
  });

  it('reconstructs a working-paper citation from a plwp.eu-style page when no labeled citation is present', () => {
    const html = `<html><head>
      <title>Pál Szilágyi: The human factor in EU competition law: The liability of non-human companies for antitrust infringements – a quick take. Nr. 2026/6.</title>
      <script type="application/ld+json">{"@type":"WebSite","name":"Pázmány Law Working Papers"}</script>
    </head><body>
      <article>
        <meta property="datePublished" content="2026-06-14T16:17:03+00:00">
        <h1>Pál Szilágyi: The human factor in EU competition law: The liability of non-human companies for antitrust infringements – a quick take. Nr. 2026/6.</h1>
        <p>ISSN 2062-9648</p>
      </article>
    </body></html>`;
    const parsed = parseHtmlPublication(html, 'https://plwp.eu/legfrissebb/310-2026-06');
    assert.equal(parsed.sourceUrl, 'https://plwp.eu/legfrissebb/310-2026-06');
    assert.match(parsed.sourceCitation, /Pál Szilágyi/);
    assert.match(parsed.sourceCitation, /Pázmány Law Working Papers 2026\/6/);
    assert.match(parsed.sourceCitation, /ISSN 2062-9648/);
    assert.doesNotMatch(parsed.sourceCitation, /Budapest/);
  });

  it('returns an empty citation when only a bare title or URL is available', () => {
    const parsed = parseHtmlPublication(
      '<html><head><title>Only a title</title></head><body><p>https://example.org/only-title</p></body></html>',
      'https://example.org/only-title'
    );
    assert.equal(parsed.sourceCitation, '');
    assert.equal(
      reconstructCitation({ title: 'Only a title', authors: [], year: '', sourceUrl: 'https://example.org/only-title' }),
      ''
    );
    assert.equal(reconstructCitation({ title: 'Only a title', authors: ['Ada Author'], year: '2024' }), '');
  });

  it('reconstructs a citation from Crossref metadata during DOI import', async () => {
    const result = await discoverPublications('https://doi.org/10.1000/import.one', {
      maxPdfBytes: 25 * 1024 * 1024,
      async fetchUrl(url) {
        if (String(url).includes('api.crossref.org')) {
          return {
            status: 200,
            headers: { 'content-type': 'application/json' },
            buffer: Buffer.from(
              JSON.stringify({
                message: {
                  title: ['Imported paper'],
                  author: [{ given: 'Ada', family: 'Author' }],
                  DOI: '10.1000/import.one',
                  issued: { 'date-parts': [[2024]] },
                  URL: 'https://papers.example/one',
                  'container-title': ['Journal of Examples'],
                  volume: '12',
                  issue: '3',
                },
              })
            ),
            contentType: 'application/json',
            finalUrl: url,
          };
        }
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          buffer: Buffer.from('<html><head><meta name="citation_title" content="Imported paper"></head></html>'),
          contentType: 'text/html',
          finalUrl: url,
        };
      },
    });
    assert.equal(result.candidates[0].sourceUrl, 'https://papers.example/one');
    assert.match(result.candidates[0].sourceCitation, /Journal of Examples/);
    assert.match(result.candidates[0].sourceCitation, /10.1000\/import.one/);
  });
});

describe('source link and citation rendering', () => {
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

  it('escapes source URL and citation on the paper view and draft form', async () => {
    const email = `cite-${Date.now()}@example.invalid`;
    const userResult = await query(
      `INSERT INTO users (email, password_hash, email_verified_at, display_name, locale, created_at)
       VALUES (:email, :hash, :now, 'Cite Author', 'hu', :now)`,
      { email, hash: hashPassword('long-enough-password'), now: nowSql() }
    );
    const storage = createStorage(config);
    const pdf = minimalPdf('Cite paper', 'Body');
    const publishedKey = await storage.put('published', 'cite.pdf', pdf);
    const draftKey = await storage.put('new_submissions', 'draft.pdf', pdf);
    const paperPublicId = publicId();
    const unsafeCitation = 'Author: Title with <script>alert(1)</script> & more.';
    await query(
      `INSERT INTO papers
        (public_id, submitter_id, title, abstract, keywords, academic_field, paper_language, doi, authors_json,
         source_url, source_citation, references_text, status, storage_folder, storage_key, original_filename, mime_type, file_sha256, published_at, created_at, updated_at)
       VALUES
        (:public_id, :submitter, 'Cite paper', 'Abstract', 'cite', 'Law', 'en', '', :authors,
         :source_url, :source_citation, 'Refs', 'published', 'published', :storage_key, 'cite.pdf', 'application/pdf', 'abc', :now, :now, :now)`,
      {
        public_id: paperPublicId,
        submitter: userResult.insertId,
        authors: JSON.stringify(['Cite Author']),
        source_url: 'https://plwp.eu/legfrissebb/310-2026-06',
        source_citation: unsafeCitation,
        storage_key: publishedKey,
        now: nowSql(),
      }
    );
    const draftResult = await query(
      `INSERT INTO papers
        (public_id, submitter_id, title, abstract, keywords, academic_field, paper_language, doi, authors_json,
         source_url, source_citation, references_text, status, storage_folder, storage_key, original_filename, mime_type, file_sha256, created_at, updated_at)
       VALUES
        (:public_id, :submitter, 'Draft cite paper', 'Abstract', 'cite', 'Law', 'en', '', :authors,
         :source_url, :source_citation, 'Refs', 'draft', 'new_submissions', :storage_key, 'draft.pdf', 'application/pdf', 'abc', :now, :now)`,
      {
        public_id: publicId(),
        submitter: userResult.insertId,
        authors: JSON.stringify(['Cite Author']),
        source_url: 'https://plwp.eu/legfrissebb/310-2026-06',
        source_citation: unsafeCitation,
        storage_key: draftKey,
        now: nowSql(),
      }
    );

    const paperHtml = await (await fetch(`${base}/papers/${paperPublicId}`)).text();
    assert.match(paperHtml, /Forrás link/);
    assert.match(
      paperHtml,
      /href="https:\/\/plwp.eu\/legfrissebb\/310-2026-06" target="_blank" rel="noopener noreferrer"/
    );
    assert.match(paperHtml, /Pontos hivatkozás/);
    assert.match(paperHtml, /Author: Title with &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; more\./);
    assert.doesNotMatch(paperHtml, /<script>alert\(1\)<\/script>/);
    assert.match(paperHtml, /Hivatkozás másolása/);
    assert.match(paperHtml, /BibTeX/);

    const englishHtml = await (await fetch(`${base}/papers/${paperPublicId}?lang=en`)).text();
    assert.match(englishHtml, /Source link/);
    assert.match(englishHtml, /Exact citation/);
    assert.match(englishHtml, /Copy citation/);

    const jar = cookieJar();
    await request(jar, '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password: 'long-enough-password' }),
    });
    const draftHtml = await (await request(jar, `/account/papers/${draftResult.insertId}`)).text();
    assert.match(draftHtml, /Forrás link/);
    assert.match(draftHtml, /Pontos hivatkozás/);
    assert.match(draftHtml, /value="https:\/\/plwp.eu\/legfrissebb\/310-2026-06"/);
    assert.match(draftHtml, /Author: Title with &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; more\./);
    assert.doesNotMatch(draftHtml, /<textarea id="source_citation"[^>]*>Author: Title with <script>/);

    const csrf = (draftHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const rejected = await request(jar, `/account/papers/${draftResult.insertId}/draft`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        _csrf: csrf,
        title: 'Draft cite paper',
        abstract: 'Abstract',
        authors: 'Cite Author',
        source_url: 'javascript:alert(1)',
        source_citation: unsafeCitation,
      }),
    });
    assert.equal(rejected.status, 302);
    const unchanged = await query(`SELECT source_url FROM papers WHERE id = :id`, { id: draftResult.insertId });
    assert.equal(unchanged[0].source_url, 'https://plwp.eu/legfrissebb/310-2026-06');
  });
});
