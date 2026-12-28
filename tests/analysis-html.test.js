'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseFindings, detailedAnalysis, analysisVisibilityNotice, localizeCitationReason } = require('../src/html');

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

  it('renders the public and submit analysis-visibility notices in Hungarian and English', () => {
    assert.match(
      analysisVisibilityNotice('hu', 'public'),
      /Az AI által készített részletes elemzés csak a szerző számára érhető el/
    );
    assert.match(
      analysisVisibilityNotice('en', 'public'),
      /The detailed AI-generated analysis is available only to the author/
    );
    assert.match(
      analysisVisibilityNotice('hu', 'submit'),
      /kizárólag a szerző számára lesz elérhető/
    );
    assert.match(
      analysisVisibilityNotice('en', 'submit'),
      /will become publicly available once you approve publication/
    );
  });
});
