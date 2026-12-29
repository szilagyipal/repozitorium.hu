'use strict';

function parseFindings(value) {
  if (value == null || value === '') return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value;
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

function textOrEmpty(value) {
  if (value == null) return '';
  return String(value).trim();
}

function looksHungarian(text) {
  const value = textOrEmpty(text);
  if (!value) return false;
  if (/[áéíóöőúüűÁÉÍÓÖŐÚÜŰ]/.test(value)) return true;
  return /\b(a|az|és|hogy|nem|van|volt|tanulmány|hivatkozás|pontszám)\b/i.test(value);
}

function pickPublicSummary(findings, locale) {
  const data = parseFindings(findings);
  const hu = textOrEmpty(data.summary_hu) || (looksHungarian(data.summary) ? textOrEmpty(data.summary) : '');
  const en = textOrEmpty(data.summary_en) || (!looksHungarian(data.summary) ? textOrEmpty(data.summary) : '');
  if (locale === 'en') return en || hu || textOrEmpty(data.summary);
  return hu || textOrEmpty(data.summary) || en;
}

function summariesFromRuns(runs) {
  const hu = [];
  const en = [];
  for (const run of runs || []) {
    const findings = parseFindings(run && run.findings_json);
    const summaryHu = textOrEmpty(findings.summary_hu) || (looksHungarian(findings.summary) ? textOrEmpty(findings.summary) : '');
    const summaryEn = textOrEmpty(findings.summary_en);
    if (summaryHu) hu.push(summaryHu);
    if (summaryEn) en.push(summaryEn);
    else if (textOrEmpty(findings.summary) && !looksHungarian(findings.summary)) en.push(textOrEmpty(findings.summary));
  }
  return {
    summary_hu: hu[0] || '',
    summary_en: en[0] || '',
  };
}

function attachPublicSummaries(merged, runs) {
  const picked = summariesFromRuns(runs);
  if (picked.summary_hu) merged.summary_hu = picked.summary_hu;
  if (picked.summary_en) merged.summary_en = picked.summary_en;
  if (!merged.summary_hu && picked.summary_hu === '' && merged.models && merged.models[0]) {
    const first = merged.models[0].findings || {};
    if (textOrEmpty(first.summary)) {
      if (looksHungarian(first.summary)) merged.summary_hu = textOrEmpty(first.summary);
      else merged.summary_en = textOrEmpty(first.summary);
    }
  }
  return merged;
}

function fillStoredSummaries(findings) {
  const data = { ...parseFindings(findings) };
  const summary = textOrEmpty(data.summary);
  const storedHu = textOrEmpty(data.summary_hu);
  if (storedHu && !looksHungarian(storedHu)) {
    if (!textOrEmpty(data.summary_en)) data.summary_en = storedHu;
    data.summary_hu = '';
  }
  if (!textOrEmpty(data.summary_hu) && summary && looksHungarian(summary)) data.summary_hu = summary;
  if (!textOrEmpty(data.summary_en) && summary && !looksHungarian(summary)) data.summary_en = summary;
  if (!textOrEmpty(data.summary) && textOrEmpty(data.summary_hu)) data.summary = data.summary_hu;
  return data;
}

function needsHungarianTranslation(findings) {
  const data = fillStoredSummaries(findings);
  return !looksHungarian(data.summary_hu);
}

module.exports = {
  parseFindings,
  looksHungarian,
  pickPublicSummary,
  summariesFromRuns,
  attachPublicSummaries,
  fillStoredSummaries,
  needsHungarianTranslation,
};
