'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { renderMarkdown } = require('../src/legal');
const { createApp } = require('../src/app');
const { closePool } = require('../src/db');
const { loadConfig } = require('../src/config');

const sample = `# Privacy notice

| Purpose | Legal basis |
| --- | --- |
| Account | Contract |
| Screening | **Consent** and \`AI\` |

- Top item
  - Nested item
    - Deeper item
- Second item

1. First numbered
2. Second numbered
   1. Nested numbered

> Quoted note

<script>alert(1)</script>
| not | a table |
`;

describe('legal markdown renderer', () => {
  it('renders tables, nested bullets, and numbered lists', () => {
    const html = renderMarkdown(sample);
    assert.match(html, /<table>/);
    assert.match(html, /<th>Purpose<\/th>/);
    assert.match(html, /<td>Account<\/td>/);
    assert.match(html, /<strong>Consent<\/strong>/);
    assert.match(html, /<code>AI<\/code>/);
    assert.match(html, /<li>Top item\s*<ul>\s*<li>Nested item\s*<ul>\s*<li>Deeper item/);
    assert.match(html, /<li>Second numbered\s*<ol>\s*<li>Nested numbered/);
    assert.match(html, /<blockquote>/);
    assert.doesNotMatch(html, /\| Purpose \|/);
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(html, /<p>\| not \| a table \|<\/p>/);
  });

  it('renders markdown links and opens external links in a new tab', () => {
    const html = renderMarkdown('See [DOI](https://doi.org/10.1000/xyz) and [home](/papers).');
    assert.match(html, /<a href="https:\/\/doi.org\/10.1000\/xyz" target="_blank" rel="noopener noreferrer">DOI<\/a>/);
    assert.match(html, /<a href="\/papers">home<\/a>/);
    assert.doesNotMatch(html, /<a href="\/papers" target="_blank"/);
  });

  it('escapes table cells and list text', () => {
    const html = renderMarkdown('| Name |\n| --- |\n| <img src=x onerror=alert(1)> |\n\n- <b>bold</b>');
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(html, /&lt;b&gt;bold&lt;\/b&gt;/);
    assert.doesNotMatch(html, /<img /);
    assert.doesNotMatch(html, /<b>/);
  });
});

describe('legal pages', () => {
  let server;
  let base;
  let dir;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repozitorium-legal-'));
    const privacy = path.join(dir, 'privacy.md');
    const consent = path.join(dir, 'consent.md');
    fs.writeFileSync(privacy, sample);
    fs.writeFileSync(consent, '# Consent\n\n1. Read the notice\n2. Confirm\n\n| Item | Required |\n| --- | --- |\n| Screening | Yes |\n');
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    process.env.PRIVACY_NOTICE_HU_PATH = privacy;
    process.env.PRIVACY_NOTICE_EN_PATH = privacy;
    process.env.CONSENT_TEXT_HU_PATH = consent;
    process.env.CONSENT_TEXT_EN_PATH = consent;
    const config = loadConfig();
    const created = await createApp({ config });
    await new Promise((resolve) => {
      server = created.app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closePool();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('renders the privacy and consent pages with tables and lists', async () => {
    const privacy = await (await fetch(`${base}/privacy`)).text();
    const consent = await (await fetch(`${base}/consent`)).text();
    assert.match(privacy, /<article class="legal">/);
    assert.match(privacy, /<table>/);
    assert.match(privacy, /<ul>/);
    assert.match(privacy, /<ol>/);
    assert.match(consent, /<table>/);
    assert.match(consent, /<ol>/);
    assert.doesNotMatch(privacy, /<script>alert/);
  });
});
