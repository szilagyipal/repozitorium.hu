'use strict';

const { attachPublicSummaries } = require('./public-summary');

function assertScore(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1 || number > 10) {
    throw new Error(`${name} must be a number from 1 to 10`);
  }
  return Math.round(number * 100) / 100;
}

function overallOf(citation, originality, methodology) {
  return Math.round(((citation + originality + methodology) / 3) * 100) / 100;
}

function combineScores(runs, method) {
  if (!method) {
    throw new Error('SCORE_COMBINATION is not configured');
  }
  const pick = (key) => {
    const values = runs.map((run) => Number(run[key])).sort((a, b) => a - b);
    if (method === 'median') {
      const mid = Math.floor(values.length / 2);
      return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
    }
    if (method === 'mean') {
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    }
    throw new Error(`Unknown SCORE_COMBINATION: ${method}`);
  };
  const citation = Math.round(pick('citation_accuracy') * 100) / 100;
  const originality = Math.round(pick('originality') * 100) / 100;
  const methodology = Math.round(pick('methodology') * 100) / 100;
  return {
    citation_accuracy: citation,
    originality,
    methodology,
    overall: overallOf(citation, originality, methodology),
  };
}

function maxDisagreement(runs) {
  const keys = ['citation_accuracy', 'originality', 'methodology'];
  let max = 0;
  for (const key of keys) {
    const values = runs.map((run) => Number(run[key]));
    max = Math.max(max, Math.max(...values) - Math.min(...values));
  }
  return Math.round(max * 100) / 100;
}

function modelsDisagree(runs, threshold) {
  if (threshold === null || threshold === undefined || Number.isNaN(Number(threshold))) {
    throw new Error('DISAGREEMENT_THRESHOLD is not configured');
  }
  return maxDisagreement(runs) >= Number(threshold);
}

function parseRunFindings(run) {
  const value = run && run.findings_json;
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function citationCheckerFromRuns(runs) {
  for (const run of runs || []) {
    const findings = parseRunFindings(run);
    if (findings.citation_checker && typeof findings.citation_checker === 'object') {
      return findings.citation_checker;
    }
  }
  return null;
}

function citationCheckerFromResult(result) {
  if (!result) return null;
  const findings = parseRunFindings({ findings_json: result.findings_json });
  if (findings.citation_checker && typeof findings.citation_checker === 'object') {
    return findings.citation_checker;
  }
  return null;
}

function mergeFindings(runs) {
  const merged = {
    limits: [
      'A score reflects an AI assessment, not a peer review and not a finding by a journal or institution.',
      'A citation that could not be checked because no permitted copy was available is reported as unchecked, not as invalid.',
      'Restricted source copies are not published or redistributed.',
    ],
    models: runs.map((run) => ({
      model_name: run.model_name,
      model_channel: run.model_channel,
      citation_accuracy: Number(run.citation_accuracy),
      originality: Number(run.originality),
      methodology: Number(run.methodology),
      findings: parseRunFindings(run),
    })),
  };
  const citationChecker = citationCheckerFromRuns(runs);
  if (citationChecker) merged.citation_checker = citationChecker;
  return attachPublicSummaries(merged, runs);
}

module.exports = {
  assertScore,
  overallOf,
  combineScores,
  maxDisagreement,
  modelsDisagree,
  mergeFindings,
  citationCheckerFromRuns,
  citationCheckerFromResult,
};
