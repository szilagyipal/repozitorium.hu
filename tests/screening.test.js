'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { combineScores, modelsDisagree, maxDisagreement } = require('../src/screening');

describe('screening score rules', () => {
  it('treats a difference of 3 or more points as a substantial disagreement', () => {
    const close = [
      { citation_accuracy: 8, originality: 7, methodology: 8 },
      { citation_accuracy: 8, originality: 7, methodology: 6 },
    ];
    const substantial = [
      { citation_accuracy: 8, originality: 7, methodology: 8 },
      { citation_accuracy: 8, originality: 7, methodology: 5 },
    ];
    assert.equal(maxDisagreement(close), 2);
    assert.equal(modelsDisagree(close, 3), false);
    assert.equal(maxDisagreement(substantial), 3);
    assert.equal(modelsDisagree(substantial, 3), true);
  });

  it('combines each category with the median and averages the three category scores', () => {
    const two = combineScores(
      [
        { citation_accuracy: 8, originality: 7, methodology: 8 },
        { citation_accuracy: 6, originality: 9, methodology: 10 },
      ],
      'median'
    );
    assert.equal(two.citation_accuracy, 7);
    assert.equal(two.originality, 8);
    assert.equal(two.methodology, 9);
    assert.equal(two.overall, 8);

    const three = combineScores(
      [
        { citation_accuracy: 9, originality: 4, methodology: 6 },
        { citation_accuracy: 5, originality: 8, methodology: 6 },
        { citation_accuracy: 7, originality: 6, methodology: 9 },
      ],
      'median'
    );
    assert.equal(three.citation_accuracy, 7);
    assert.equal(three.originality, 6);
    assert.equal(three.methodology, 6);
    assert.equal(three.overall, 6.33);
  });
});
