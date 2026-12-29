'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  parseFindings,
  detailedAnalysis,
  analysisVisibilityNotice,
  localizeCitationReason,
  citationCheckerSection,
} = require('../src/html');

describe('author-only detailed analysis rendering', () => {
  it('parses findings_json from objects and JSON strings, and ignores invalid values', () => {
    const objectFindings = { summary: 'from object' };
    assert.deepEqual(parseFindings(objectFindings), objectFindings);
    assert.deepEqual(parseFindings('{"summary":"from string"}'), { summary: 'from string' });
    assert.deepEqual(parseFindings('not-json'), {});
    assert.deepEqual(parseFindings(null), {});
    assert.deepEqual(parseFindings(['nope']), {});
  });

  it('renders summaries, notes, concerns, and citations, including JSON-string findings', () => {
    const html = detailedAnalysis('hu', [
      {
        model_name: 'model-a',
        citation_accuracy: 8,
        originality: 7,
        methodology: 8,
        findings_json: JSON.stringify({
          summary: 'Overall assessment text',
          originality_note: 'Originality reasoning',
          methodology_note: 'Methodology reasoning',
          concerns: ['Missing page numbers'],
          citations: [
            {
              n: 1,
              reference: 'Example cited work',
              doi: '10.0000/example.analysis',
              status: 'checked',
              reason: 'metadata matched',
              model_note: 'Supports the cited claim',
            },
          ],
        }),
      },
    ]);
    assert.match(html, /Részletes elemzés \(csak a szerző számára látható\)/);
    assert.match(html, /Overall assessment text/);
    assert.match(html, /Originality reasoning/);
    assert.match(html, /Methodology reasoning/);
    assert.match(html, /Missing page numbers/);
    assert.match(html, /Example cited work/);
    assert.match(html, /ellenőrzött/);
    assert.match(html, /Supports the cited claim/);
    assert.match(html, /href="https:\/\/doi.org\/10.0000\/example.analysis"/);
    assert.match(html, /<ul class="citation-list">/);
    assert.doesNotMatch(html, /<ol>/);
    assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  });

  it('escapes model output and survives older minimal runs', () => {
    const html = detailedAnalysis('en', [
      {
        model_name: '<script>alert(1)</script>',
        citation_accuracy: 6,
        originality: 6,
        methodology: 6,
        findings_json: {
          summary: '<img src=x onerror=alert(1)>',
          originality_note: '" onclick="alert(1)',
          methodology_note: '<b>method</b>',
          concerns: ['<script>concern</script>'],
          citations: [
            {
              n: 2,
              reference: '<em>ref</em>',
              doi: 'javascript:alert(1)',
              status: 'problem',
              reason: '<svg/onload=alert(1)>',
              model_note: '<script>note</script>',
            },
          ],
        },
      },
      {
        model_name: 'legacy-model',
        citation_accuracy: 5,
        originality: 5,
        methodology: 5,
        findings_json: { citations: [{ status: 'unchecked', reason: 'no permitted copy' }] },
      },
    ]);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(html, /&quot; onclick=&quot;alert\(1\)/);
    assert.match(html, /&lt;script&gt;concern&lt;\/script&gt;/);
    assert.match(html, /&lt;em&gt;ref&lt;\/em&gt;/);
    assert.match(html, /&lt;script&gt;note&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.doesNotMatch(html, /<img src=x/);
    assert.doesNotMatch(html, /href="javascript:/);
    assert.match(html, /javascript:alert\(1\)/);
    assert.match(html, /invalid/);
    assert.match(html, /legacy-model/);
    assert.match(html, /unchecked/);
    assert.match(html, /No permitted copy of the cited work was available/);
  });

  it('maps stored English and Hungarian default citation reasons into the page language', () => {
    assert.equal(
      localizeCitationReason('hu', 'no permitted copy of the cited work was available'),
      'A hivatkozott munka engedélyezett példánya nem volt elérhető.'
    );
    assert.equal(
      localizeCitationReason('en', 'a hivatkozott munka engedélyezett példánya nem volt elérhető'),
      'No permitted copy of the cited work was available.'
    );
    assert.equal(
      localizeCitationReason(
        'hu',
        'cited work not found in OpenAlex or Crossref, and no permitted copy was available'
      ),
      'A hivatkozott munka nem található az OpenAlex vagy a Crossref adatbázisban, és engedélyezett példány sem volt elérhető.'
    );
    const html = detailedAnalysis('hu', [
      {
        model_name: 'model-a',
        citation_accuracy: 7,
        originality: 7,
        methodology: 7,
        findings_json: {
          citations: [
            {
              status: 'unchecked',
              reason: 'cited work not found in OpenAlex or Crossref, and no permitted copy was available',
            },
          ],
        },
      },
    ]);
    assert.match(html, /A hivatkozott munka nem található az OpenAlex vagy a Crossref adatbázisban/);
    assert.doesNotMatch(html, /cited work not found in OpenAlex or Crossref/);
  });

  it('renders citation-checker results in Hungarian and English and omits missing data', () => {
    const checker = {
      status: 'ok',
      summary: {
        references: { checked: 2, correct: 1, minor: 0, major: 1, skipped: 0 },
        claims: { checked: 1, supported: 1, inconclusive: 0, no_fulltext: 0 },
      },
      references: [
        {
          id: 'ref-1',
          title: 'Attention Is All You Need',
          authors: 'Ashish Vaswani',
          year: 2017,
          status: 'CORRECT',
          matched_source: 'openalex',
          discrepancies: [],
          urls: ['https://openalex.org/W1'],
        },
        {
          id: 'ref-2',
          title: '<script>bad-ref</script>',
          status: 'MAJOR_INCONSISTENCY',
          matched_source: null,
          discrepancies: ['title mismatch'],
          urls: ['javascript:alert(1)'],
        },
      ],
      claims: [
        {
          ref_id: 'ref-1',
          claim: 'Transformers rely on attention.',
          verdict: 'SUPPORTED',
          rationale: 'The cited paper states this.',
          evidence: ['The dominant sequence transduction models are based on attention.'],
        },
      ],
    };
    const hu = detailedAnalysis('hu', [{ model_name: 'model-a', citation_accuracy: 8, originality: 7, methodology: 8, findings_json: {} }], checker);
    assert.match(hu, /Antigravity hivatkozás-ellenőrzés/);
    assert.match(hu, /helyes/);
    assert.match(hu, /jelentős eltérés/);
    assert.match(hu, /alátámasztott/);
    assert.match(hu, /Attention Is All You Need/);
    assert.match(hu, /The dominant sequence transduction models are based on attention/);
    assert.match(hu, /&lt;script&gt;bad-ref&lt;\/script&gt;/);
    assert.doesNotMatch(hu, /<script>bad-ref<\/script>/);
    assert.doesNotMatch(hu, /href="javascript:/);

    const en = citationCheckerSection('en', checker);
    assert.match(en, /Antigravity citation check/);
    assert.match(en, /minor inconsistency|major inconsistency/);
    assert.match(en, /supported/);
    assert.match(en, /full text unavailable|Checked claims/);

    const omitted = detailedAnalysis('hu', [
      { model_name: 'legacy-model', citation_accuracy: 5, originality: 5, methodology: 5, findings_json: {} },
    ]);
    assert.doesNotMatch(omitted, /Antigravity hivatkozás-ellenőrzés/);

    const failed = citationCheckerSection('hu', { status: 'failed', error: 'timeout' });
    assert.match(failed, /A hivatkozás-ellenőrzés nem futott le/);
    const failedEn = citationCheckerSection('en', { status: 'failed', error: 'timeout' });
    assert.match(failedEn, /The citation check did not complete/);

    const accepted = citationCheckerSection('hu', {
      status: 'ok',
      summary: { references: { checked: 1, correct: 0, minor: 0, major: 0, skipped: 0, accepted_practice: 1 }, claims: {} },
      references: [{
        id: 'ref-cjeu',
        title: 'Commission v Example',
        status: 'ACCEPTED_PRACTICE',
        discrepancies: ['pages: I-00000'],
      }],
      claims: [],
    });
    assert.match(accepted, /Elfogadott hivatkozási gyakorlat \(EBHT\/ECR 00000 helyőrző\)/);
    assert.match(accepted, /status-accepted/);
    assert.doesNotMatch(accepted, /status-major/);
    const acceptedEn = citationCheckerSection('en', {
      status: 'ok',
      summary: { references: { checked: 1, accepted_practice: 1 }, claims: {} },
      references: [{ id: 'ref-cjeu', title: 'Commission v Example', status: 'ACCEPTED_PRACTICE' }],
      claims: [],
    });
    assert.match(acceptedEn, /Accepted citation practice \(ECR 00000 placeholder\)/);

    const unindexed = citationCheckerSection('en', {
      status: 'ok',
      summary: { references: { checked: 1, case_law_unindexed: 1 }, claims: {} },
      references: [{ id: 'ref-ecli', title: 'Höfner', status: 'CASE_LAW_UNINDEXED' }],
      claims: [],
    });
    assert.match(unindexed, /not verifiable in Crossref\/OpenAlex \(case law\)/);
    assert.match(unindexed, /status-unindexed/);
    const unindexedHu = citationCheckerSection('hu', {
      status: 'ok',
      summary: { references: { checked: 1, case_law_unindexed: 1 }, claims: {} },
      references: [{ id: 'ref-ecli', title: 'Höfner', status: 'CASE_LAW_UNINDEXED' }],
      claims: [],
    });
    assert.match(unindexedHu, /Nem ellenőrizhető a Crossref\/OpenAlex adatbázisban \(esetjog\)/);
  });

  it('renders the public and submit analysis-visibility notices in Hungarian and English', () => {
    assert.match(
      analysisVisibilityNotice('hu', 'public'),
      /alapértelmezés szerint csak a szerző számára érhető el/
    );
    assert.match(
      analysisVisibilityNotice('en', 'public'),
      /available only to the author by default/
    );
    assert.match(
      analysisVisibilityNotice('hu', 'submit'),
      /alapértelmezés szerint csak a szerző számára érhető el/
    );
    assert.match(
      analysisVisibilityNotice('en', 'submit'),
      /available only to the author by default/
    );
  });
});
