'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { suggestedCitation, bibtex, ris, endnote, citationMetaTags } = require('../src/citations');

const config = { appUrl: 'https://repozitorium.hu' };
const paper = {
  public_id: 'r8085ec9108ca',
  title: 'The human factor in EU competition law',
  authors_json: ['Pál Szilágyi'],
  published_at: '2026-12-28 10:00:00',
  created_at: '2026-12-28 10:00:00',
  doi: '10.1234/example.doi',
  source_url: 'https://plwp.eu/legfrissebb/310-2026-06',
  source_citation: 'Szilágyi, The human factor, Pázmány Law Working Papers 2026/06',
  abstract: 'Abstract text',
  paper_language: 'en',
};

describe('suggested citation includes the original publication', () => {
  it('puts the original publication first, then the repository URL', () => {
    const hu = suggestedCitation(config, paper, 'hu');
    const en = suggestedCitation(config, paper, 'en');
    assert.match(hu, /Szilágyi, The human factor/);
    assert.match(hu, /Elérhető: repozitorium.hu: https:\/\/repozitorium.hu\/papers\/r8085ec9108ca/);
    assert.match(en, /Available at repozitorium.hu: https:\/\/repozitorium.hu\/papers\/r8085ec9108ca/);
    assert.ok(hu.indexOf('Szilágyi, The human factor') < hu.indexOf('Elérhető:'));
  });

  it('records the original publication in BibTeX, RIS, and EndNote', () => {
    assert.match(bibtex(config, paper), /journal = \{Szilágyi, The human factor/);
    assert.match(bibtex(config, paper), /howpublished = \{https:\/\/plwp.eu\/legfrissebb\/310-2026-06\}/);
    assert.match(ris(config, paper), /JO  - Szilágyi, The human factor/);
    assert.match(ris(config, paper), /L2  - https:\/\/plwp.eu\/legfrissebb\/310-2026-06/);
    assert.match(endnote(config, paper), /%J Szilágyi, The human factor/);
  });

  it('emits Highwire and Dublin Core citation tags', () => {
    const tags = citationMetaTags(config, paper);
    assert.match(tags, /citation_title/);
    assert.match(tags, /citation_author/);
    assert.match(tags, /citation_pdf_url/);
    assert.match(tags, /citation_doi/);
    assert.match(tags, /citation_abstract_html_url/);
    assert.match(tags, /citation_publisher/);
    assert.match(tags, /DC.title/);
  });
});
