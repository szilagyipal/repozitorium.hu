'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { closePool, query } = require('../src/db');
const { loadConfig } = require('../src/config');
const { hashPassword, nowSql, publicId } = require('../src/crypto-util');
const { createStorage } = require('../src/storage');
const { minimalPdf } = require('../scripts/pdf');
const { anchor, isExternalHref } = require('../src/links');

describe('link targets', () => {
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

  it('marks external anchors for a new tab and leaves internal anchors unchanged', () => {
    assert.equal(isExternalHref('https://doi.org/10.1/xyz'), true);
    assert.equal(isExternalHref('/papers'), false);
    assert.match(anchor('https://orcid.org/0000-0001-2345-6789', 'ORCID'), /target="_blank" rel="noopener noreferrer"/);
    assert.doesNotMatch(anchor('/submit', 'Submit'), /target="_blank"/);
    assert.doesNotMatch(
      anchor('http://127.0.0.1:3000/papers/abc', 'http://127.0.0.1:3000/papers/abc', { appUrl: 'http://127.0.0.1:3000' }),
      /target="_blank"/
    );
    assert.match(anchor('/papers/abc/file', 'Open PDF', { newTab: true }), /target="_blank" rel="noopener noreferrer"/);
  });

  it('opens DOI, licence, PDF, ORCID, and MTMT links in a new tab', async () => {
    const email = `links-${Date.now()}@example.invalid`;
    const userResult = await query(
      `INSERT INTO users (email, password_hash, email_verified_at, display_name, mtmt_id, mtmt_url, orcid, affiliation, locale, created_at)
       VALUES (:email, :hash, :now, 'Link Author', '10000002', 'https://m2.mtmt.hu/gui2/?type=authors&mode=browse&sel=authors10000002', '0000-0002-1825-0097', 'Example', 'hu', :now)`,
      { email, hash: hashPassword('long-enough-password'), now: nowSql() }
    );
    const storage = createStorage(config);
    const pdf = minimalPdf('Link paper', 'Body');
    const storageKey = await storage.put('published', 'link.pdf', pdf);
    const paperPublicId = publicId();
    await query(
      `INSERT INTO papers
        (public_id, submitter_id, title, abstract, keywords, academic_field, paper_language, doi, authors_json,
         references_text, status, storage_folder, storage_key, original_filename, mime_type, file_sha256, published_at, created_at, updated_at)
       VALUES
        (:public_id, :submitter, 'Link paper', 'Abstract', 'links', 'Law', 'en', '10.1000/link.test', :authors,
         'See https://example.org/ref for the source.', 'published', 'published', :storage_key, 'link.pdf', 'application/pdf', 'abc', :now, :now, :now)`,
      {
        public_id: paperPublicId,
        submitter: userResult.insertId,
        authors: JSON.stringify(['Link Author']),
        storage_key: storageKey,
        now: nowSql(),
      }
    );

    const paperHtml = await (await fetch(`${base}/papers/${paperPublicId}`)).text();
    assert.match(paperHtml, /href="https:\/\/doi.org\/10.1000\/link.test" target="_blank" rel="noopener noreferrer"/);
    assert.match(paperHtml, /href="https:\/\/creativecommons.org\/licenses\/by\/4.0\/" target="_blank" rel="noopener noreferrer"/);
    assert.match(paperHtml, new RegExp(`href="/papers/${paperPublicId}/download"[^>]*target="_blank" rel="noopener noreferrer"`));
    assert.match(paperHtml, new RegExp(`href="/papers/${paperPublicId}/file"[^>]*target="_blank" rel="noopener noreferrer"`));
    assert.match(paperHtml, /href="https:\/\/example.org\/ref" target="_blank" rel="noopener noreferrer"/);
    assert.doesNotMatch(paperHtml, new RegExp(`href="http://127\\.0\\.0\\.1:[0-9]+/papers/${paperPublicId}"[^>]*target="_blank"`));
    assert.match(paperHtml, /href="\/papers"/);
    assert.doesNotMatch(paperHtml, /href="\/papers" target="_blank"/);

    const authorHtml = await (await fetch(`${base}/authors/${userResult.insertId}`)).text();
    assert.match(authorHtml, /href="https:\/\/orcid.org\/0000-0002-1825-0097" target="_blank" rel="noopener noreferrer"/);
    assert.match(authorHtml, /href="https:\/\/m2.mtmt.hu\/gui2\/\?type=authors&amp;mode=browse&amp;sel=authors10000002" target="_blank" rel="noopener noreferrer"/);
  });
});
