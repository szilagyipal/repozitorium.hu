'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  fillStoredSummaries,
  looksHungarian,
  needsHungarianTranslation,
  pickPublicSummary,
} = require('../src/public-summary');

describe('public summary language handling', () => {
  it('copies a Hungarian summary into summary_hu and does not treat English as Hungarian', () => {
    const filled = fillStoredSummaries({ summary: 'A hivatkozások pontosak.' });
    assert.equal(filled.summary_hu, 'A hivatkozások pontosak.');
    assert.equal(needsHungarianTranslation(filled), false);

    const english = fillStoredSummaries({
      summary: 'The citations are accurate.',
      summary_hu: 'The citations are accurate.',
    });
    assert.equal(english.summary_hu, '');
    assert.equal(english.summary_en, 'The citations are accurate.');
    assert.equal(needsHungarianTranslation(english), true);
    assert.equal(looksHungarian('The citations are accurate.'), false);
    assert.equal(looksHungarian('The screening found that the citations are mostly accurate.'), false);
    assert.equal(looksHungarian("Footnote 30 is 'Ibid.' and does not identify a cited source."), false);
    assert.equal(looksHungarian('This is a paper about a court.'), false);
    assert.equal(looksHungarian('A hivatkozások pontosak.'), true);
    assert.equal(pickPublicSummary({ summary_en: 'The citations are accurate.' }, 'hu'), 'The citations are accurate.');
  });
});
