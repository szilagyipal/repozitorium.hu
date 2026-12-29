'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createApp } = require('../src/app');
const { closePool, query } = require('../src/db');
const { minimalPdf } = require('../scripts/pdf');
const { loadConfig } = require('../src/config');
const { setSpecFromField, languageToIso, xmlEscape } = require('../src/oai-pmh');

const FIXTURES = path.join(__dirname, 'fixtures');
const SET_SPEC_PATTERN = /^[A-Za-z0-9\-_.!~*'()]+(?::[A-Za-z0-9\-_.!~*'()]+)*$/;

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

function validateAgainstSchema(xml, schemaName) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oai-xsd-'));
  const xmlPath = path.join(dir, 'response.xml');
  fs.writeFileSync(xmlPath, xml);
  execFileSync('xmllint', ['--noout', '--nonet', '--schema', path.join(FIXTURES, schemaName), xmlPath], {
    env: {
      ...process.env,
      XML_CATALOG_FILES: path.join(FIXTURES, 'xml-catalog.xml'),
    },
    encoding: 'utf8',
  });
}

function extractDc(xml) {
  const match = xml.match(/<oai_dc:dc[\s\S]*?<\/oai_dc:dc>/);
  assert.ok(match, 'expected an oai_dc:dc metadata block');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${match[0]}`;
}

function extractIdentifierDescription(xml) {
  const match = xml.match(/<oai-identifier[\s\S]*?<\/oai-identifier>/);
  assert.ok(match, 'expected an oai-identifier description');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${match[0]}`;
}

describe('OAI setSpec and language helpers', () => {
  it('folds Hungarian academic fields into ASCII setSpecs', () => {
    assert.equal(setSpecFromField('Jogtudomány'), 'jogtudomany');
    assert.equal(setSpecFromField('Jogtudomány, versenyjog'), 'jogtudomany:versenyjog');
    assert.equal(setSpecFromField('Árvíztűrő tükörfúrógép'), 'arvizturo-tukorfurogep');
    assert.equal(setSpecFromField(''), 'egyeb');
    assert.equal(setSpecFromField('   '), 'egyeb');
    assert.match(setSpecFromField('Jogtudomány'), SET_SPEC_PATTERN);
  });

  it('maps stored language values to ISO 639-1 and omits unknowns', () => {
    assert.equal(languageToIso('angol'), 'en');
    assert.equal(languageToIso('English'), 'en');
    assert.equal(languageToIso('en'), 'en');
    assert.equal(languageToIso('eng'), 'en');
    assert.equal(languageToIso('magyar'), 'hu');
    assert.equal(languageToIso('hu'), 'hu');
    assert.equal(languageToIso('hun'), 'hu');
    assert.equal(languageToIso('klingon'), '');
    assert.equal(languageToIso(''), '');
  });

  it('escapes XML markup in metadata values', () => {
    assert.equal(xmlEscape(`A & B <C> "D" 'E'`), 'A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;');
  });
});

describe('OAI-PMH harvest endpoint', () => {
  let server;
  let base;
  let config;

  before(async () => {
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    config = loadConfig();
    config.oai.pageSize = 50;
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
    form.set('abstract', extra.abstract || 'OAI harvest abstract.');
    form.set('authors', 'Teszt Szerző');
    form.set('keywords', extra.keywords || 'versenyjog, adatvédelem');
    form.set('academic_field', extra.academic_field == null ? 'Jogtudomány' : extra.academic_field);
    form.set('paper_language', extra.paper_language == null ? 'angol' : extra.paper_language);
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
    return (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
  }

  it('returns valid Identify, ListSets, and ListRecords XML for OpenAlex harvesting', async () => {
    const author = await registerAndLogin('oai-harvest');
    const paper = await submitAndPublish(author.jar, `OAI harvest ${Date.now()} & <check>`, {
      openalex: true,
      doi: 'https://doi.org/10.2139/ssrn.1920463',
      source_url: 'https://plwp.eu/legfrissebb/310-2026-06',
      source_citation: 'Szilágyi, Pázmány Law Working Papers 2026/06',
      academic_field: 'Jogtudomány, versenyjog',
      paper_language: 'angol',
    });
    const emptyField = await submitAndPublish(author.jar, `OAI empty field ${Date.now()}`, {
      openalex: true,
      academic_field: '',
      paper_language: 'magyar',
    });
    const unknownLang = await submitAndPublish(author.jar, `OAI unknown language ${Date.now()}`, {
      openalex: true,
      academic_field: 'Közgazdaságtan',
      paper_language: 'klingon',
    });

    const identifyRes = await request(null, '/oai?verb=Identify');
    const identify = await identifyRes.text();
    assert.equal(identifyRes.status, 200);
    assert.equal(identifyRes.headers.get('content-type'), 'text/xml; charset=utf-8');
    assert.match(identify, /<oai-identifier /);
    assert.match(identify, /<repositoryIdentifier>repozitorium.hu<\/repositoryIdentifier>/);
    assert.match(identify, /<sampleIdentifier>oai:repozitorium.hu:/);
    validateAgainstSchema(identify, 'oai-response.xsd');
    validateAgainstSchema(extractIdentifierDescription(identify), 'oai-identifier.xsd');

    const setsRes = await request(null, '/oai?verb=ListSets');
    const sets = await setsRes.text();
    validateAgainstSchema(sets, 'oai-response.xsd');
    assert.match(sets, /<setSpec>jogtudomany<\/setSpec>/);
    assert.match(sets, /<setName>Jogtudomány<\/setName>/);
    assert.match(sets, /<setSpec>jogtudomany:versenyjog<\/setSpec>/);
    assert.match(sets, /<setName>Jogtudomány, versenyjog<\/setName>/);
    assert.match(sets, /<setSpec>kozgazdasagtan<\/setSpec>/);
    assert.match(sets, /<setSpec>egyeb<\/setSpec>/);
    assert.doesNotMatch(sets, /<setSpec>Jogtudomány/);

    const listRes = await request(null, '/oai?verb=ListRecords&metadataPrefix=oai_dc');
    const list = await listRes.text();
    validateAgainstSchema(list, 'oai-response.xsd');
    validateAgainstSchema(extractDc(list), 'oai_dc.xsd');
    assert.match(list, new RegExp(`oai:repozitorium.hu:${paper.public_id}`));
    assert.match(list, /<setSpec>jogtudomany:versenyjog<\/setSpec>/);
    assert.match(list, /<dc:language>en<\/dc:language>/);
    assert.doesNotMatch(list, /<dc:language>angol<\/dc:language>/);
    assert.match(list, new RegExp(`<dc:identifier>${config.appUrl.replace(/\/$/, '')}/papers/${paper.public_id}</dc:identifier>`));
    assert.match(list, new RegExp(`/papers/${paper.public_id}/file</dc:identifier>`));
    assert.match(list, new RegExp(`/papers/${paper.public_id}/download</dc:identifier>`));
    assert.match(list, /<dc:identifier>https:\/\/doi.org\/10.2139\/ssrn.1920463<\/dc:identifier>/);
    assert.match(list, /<dc:source>Szilágyi, Pázmány Law Working Papers 2026\/06<\/dc:source>/);
    assert.match(list, /<dc:relation>https:\/\/plwp.eu\/legfrissebb\/310-2026-06<\/dc:relation>/);
    assert.match(list, /<dc:subject>Jogtudomány, versenyjog<\/dc:subject>/);
    assert.match(list, /<dc:subject>versenyjog<\/dc:subject>/);
    assert.match(list, /<dc:format>application\/pdf<\/dc:format>/);
    assert.match(list, /<dc:publisher>repozitorium.hu<\/dc:publisher>/);
    assert.match(list, /<dc:rights>https:\/\/creativecommons.org\/licenses\/by\/4.0\/<\/dc:rights>/);
    assert.match(list, /<dc:rights>CC BY 4.0<\/dc:rights>/);
    assert.match(list, /<dc:type>Text<\/dc:type>/);
    assert.match(list, /<dc:type>workingPaper<\/dc:type>/);
    assert.match(list, /<dc:type>info:eu-repo\/semantics\/openAccess<\/dc:type>/);
    assert.match(list, /OAI harvest .* &amp; &lt;check&gt;/);
    assert.match(list, new RegExp(`oai:repozitorium.hu:${emptyField.public_id}`));
    assert.match(list, /<setSpec>egyeb<\/setSpec>/);
    const unknownRecord = await (
      await request(null, `/oai?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:repozitorium.hu:${unknownLang.public_id}`)
    ).text();
    validateAgainstSchema(unknownRecord, 'oai-response.xsd');
    assert.doesNotMatch(unknownRecord, /<dc:language>/);

    const filtered = await (await request(null, '/oai?verb=ListIdentifiers&metadataPrefix=oai_dc&set=jogtudomany')).text();
    assert.match(filtered, new RegExp(`oai:repozitorium.hu:${paper.public_id}`));
    assert.doesNotMatch(filtered, new RegExp(`oai:repozitorium.hu:${emptyField.public_id}`));

    const pdf = await request(null, `/papers/${paper.public_id}/file`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  });

  it('does not change OAI responses for cookies, sessions, or language query params', async () => {
    const author = await registerAndLogin('oai-cookie');
    const anonymous = await (await request(null, '/oai?verb=Identify')).text();
    const withLang = await request(null, '/oai?verb=Identify&lang=en');
    const langXml = await withLang.text();
    const withCookie = await (await request(author.jar, '/oai?verb=Identify')).text();
    const stripDate = (xml) => xml.replace(/<responseDate>[^<]+<\/responseDate>/, '');
    assert.equal(stripDate(anonymous), stripDate(langXml));
    assert.equal(stripDate(anonymous), stripDate(withCookie));
    assert.equal(withLang.headers.get('set-cookie'), null);
  });

  it('supports POST, resumption tokens, and protocol errors', async () => {
    const author = await registerAndLogin('oai-protocol');
    const field = `Történelem ${Date.now()}`;
    const setSpec = setSpecFromField(field);
    await submitAndPublish(author.jar, `OAI page A ${Date.now()}`, { openalex: true, academic_field: field });
    await submitAndPublish(author.jar, `OAI page B ${Date.now()}`, { openalex: true, academic_field: field });
    await submitAndPublish(author.jar, `OAI page C ${Date.now()}`, { openalex: true, academic_field: field });

    const posted = await request(null, '/oai', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'verb=Identify',
    });
    const postedXml = await posted.text();
    assert.equal(posted.headers.get('content-type'), 'text/xml; charset=utf-8');
    validateAgainstSchema(postedXml, 'oai-response.xsd');

    config.oai.pageSize = 2;
    const first = await (await request(null, `/oai?verb=ListRecords&metadataPrefix=oai_dc&set=${setSpec}`)).text();
    validateAgainstSchema(first, 'oai-response.xsd');
    assert.match(first, /<resumptionToken[^>]*completeListSize="3"[^>]*cursor="0"/);
    const token = (first.match(/<resumptionToken[^>]*>([^<]+)<\/resumptionToken>/) || [])[1];
    assert.ok(token);
    const second = await (
      await request(null, `/oai?verb=ListRecords&resumptionToken=${encodeURIComponent(token)}`)
    ).text();
    validateAgainstSchema(second, 'oai-response.xsd');
    assert.match(second, /<resumptionToken completeListSize="3" cursor="2"><\/resumptionToken>/);
    config.oai.pageSize = 50;

    const badVerb = await (await request(null, '/oai?verb=NotAVerb')).text();
    assert.match(badVerb, /<error code="badVerb">/);
    assert.match(badVerb, /<request>http:\/\/127\.0\.0\.1:\d+\/oai<\/request>/);
    validateAgainstSchema(badVerb, 'oai-response.xsd');

    const missingPrefix = await (await request(null, '/oai?verb=ListRecords')).text();
    assert.match(missingPrefix, /<error code="badArgument">/);
    assert.doesNotMatch(missingPrefix, /<request verb=/);

    const badFormat = await (await request(null, '/oai?verb=ListRecords&metadataPrefix=marc')).text();
    assert.match(badFormat, /<error code="cannotDisseminateFormat">/);

    const missingId = await (
      await request(null, '/oai?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:repozitorium.hu:missing')
    ).text();
    assert.match(missingId, /<error code="idDoesNotExist">/);

    const badDate = await (await request(null, '/oai?verb=ListRecords&metadataPrefix=oai_dc&from=2026-13-40')).text();
    assert.match(badDate, /<error code="badArgument">/);

    const mixedGranularity = await (
      await request(null, '/oai?verb=ListRecords&metadataPrefix=oai_dc&from=2026-12-01&until=2026-12-02T00:00:00Z')
    ).text();
    assert.match(mixedGranularity, /<error code="badArgument">/);

    const reversed = await (
      await request(null, '/oai?verb=ListRecords&metadataPrefix=oai_dc&from=2026-12-31&until=2026-12-01')
    ).text();
    assert.match(reversed, /<error code="badArgument">/);

    const none = await (
      await request(null, '/oai?verb=ListRecords&metadataPrefix=oai_dc&from=1999-01-01&until=1999-01-02')
    ).text();
    assert.match(none, /<error code="noRecordsMatch">/);

    const badSet = await (await request(null, '/oai?verb=ListRecords&metadataPrefix=oai_dc&set=Jogtudomány')).text();
    assert.match(badSet, /<error code="badArgument">/);

    const identifyExtra = await (await request(null, '/oai?verb=Identify&metadataPrefix=oai_dc')).text();
    assert.match(identifyExtra, /<error code="badArgument">/);
  });

  it('keeps earliestDatestamp at the earliest record, including deletions', async () => {
    const author = await registerAndLogin('oai-deleted');
    const paper = await submitAndPublish(author.jar, `OAI deleted ${Date.now()}`, { openalex: true });
    const before = await query(`SELECT MIN(datestamp) AS earliest FROM oai_records`);
    const accountHtml = await (await request(author.jar, `/account/papers/${paper.id}`)).text();
    const csrf = (accountHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    await request(author.jar, `/account/papers/${paper.id}/withdraw`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf }),
    });
    const identify = await (await request(null, '/oai?verb=Identify')).text();
    const earliest = (identify.match(/<earliestDatestamp>([^<]+)<\/earliestDatestamp>/) || [])[1];
    const expected = new Date(before[0].earliest).toISOString().replace(/\.\d{3}Z$/, 'Z');
    assert.equal(earliest, expected);
    const deleted = await (
      await request(null, `/oai?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:repozitorium.hu:${paper.public_id}`)
    ).text();
    assert.match(deleted, /status="deleted"/);
    assert.doesNotMatch(deleted, /<metadata>/);
    validateAgainstSchema(deleted, 'oai-response.xsd');
  });
});
