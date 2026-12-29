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

const HU_STOPWORDS = new Set(['és', 'hogy', 'nem', 'az', 'egy', 'van', 'volt', 'tanulmány', 'hivatkozás', 'pontszám']);
const EN_STOPWORDS = new Set(['the', 'and', 'of', 'is', 'to', 'that', 'for', 'with', 'this', 'from']);

function languageTokens(text) {
  return textOrEmpty(text).toLowerCase().match(/[a-záéíóöőúüű]+/gi) || [];
}

function hungarianDiacriticRatio(text) {
  const letters = [...textOrEmpty(text)].filter((ch) => /\p{L}/u.test(ch));
  if (!letters.length) return 0;
  const marked = letters.filter((ch) => /[áéíóöőúüű]/i.test(ch)).length;
  return marked / letters.length;
}

function looksHungarian(text) {
  const value = textOrEmpty(text);
  if (!value) return false;
  const tokens = languageTokens(value);
  const huHits = tokens.filter((token) => HU_STOPWORDS.has(token)).length;
  const enHits = tokens.filter((token) => EN_STOPWORDS.has(token)).length;
  const ratio = hungarianDiacriticRatio(value);
  if (ratio >= 0.02 && huHits >= enHits) return true;
  if (ratio > 0 && huHits >= 1 && huHits >= enHits) return true;
  return huHits >= 2 && huHits > enHits;
}

function looksEnglish(text) {
  const value = textOrEmpty(text);
  if (!value || looksHungarian(value)) return false;
  const tokens = languageTokens(value);
  return tokens.some((token) => EN_STOPWORDS.has(token)) || /[A-Za-z]/.test(value);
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
  looksEnglish,
  pickPublicSummary,
  summariesFromRuns,
  attachPublicSummaries,
  fillStoredSummaries,
  needsHungarianTranslation,
};
