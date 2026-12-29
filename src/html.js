'use strict';

const { t } = require('./i18n');
const { escapeHtml } = require('./legal');
const { authorList, formatDate } = require('./citations');

function statusLabel(locale, status) {
  const map = {
    draft: 'statusDraft',
    submitted: 'statusSubmitted',
    screening: 'statusScreening',
    awaiting_third_model: 'statusAwaitingThird',
    referred_to_owner: 'statusReferred',
    awaiting_author: 'statusAwaitingAuthor',
    published: 'statusPublished',
    withdrawn: 'statusWithdrawn',
    deleted: 'statusDeleted',
  };
  return t(locale, map[status] || status);
}

function layout({ locale, title, user, config, csrf, body, flash, head }) {
  const preview = config.previewMode
    ? `<div class="preview-banner" role="status">${escapeHtml(t(locale, 'previewBanner'))} <a href="/preview/mailbox">${escapeHtml(t(locale, 'previewMailbox'))}</a></div>`
    : '';
  const flashHtml = flash ? `<p class="flash" role="status">${escapeHtml(flash)}</p>` : '';
  const accountLinks = user
    ? `<a href="/account">${escapeHtml(t(locale, 'navAccount'))}</a>
       <form class="inline" method="post" action="/logout"><input type="hidden" name="_csrf" value="${escapeHtml(csrf || '')}"><button type="submit">${escapeHtml(t(locale, 'navLogout'))}</button></form>`
    : `<a href="/login">${escapeHtml(t(locale, 'navLogin'))}</a>
       <a href="/register">${escapeHtml(t(locale, 'navRegister'))}</a>`;
  const agentation = config.previewMode
    ? `<div id="agentation-root"></div><script src="/js/agentation.js" defer></script>`
    : '';

  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · ${escapeHtml(t(locale, 'siteName'))}</title>
  <link rel="stylesheet" href="/css/app.css">
  ${head || ''}
</head>
<body>
  <a class="skip-link" href="#content">${escapeHtml(t(locale, 'skipToContent'))}</a>
  ${preview}
  <header class="site-header">
    <div class="wrap header-row">
      <a class="wordmark" href="/">${escapeHtml(t(locale, 'siteName'))}</a>
      <button class="menu-button" type="button" aria-expanded="false" aria-controls="site-nav">${escapeHtml(t(locale, 'menu'))}</button>
      <nav class="nav" id="site-nav" aria-label="${escapeHtml(t(locale, 'primaryNav'))}">
        <a href="/papers">${escapeHtml(t(locale, 'navPapers'))}</a>
        <a href="/submit">${escapeHtml(t(locale, 'navSubmit'))}</a>
        <a href="/privacy">${escapeHtml(t(locale, 'navPrivacy'))}</a>
        ${accountLinks}
        <a href="/lang/hu" lang="hu" hreflang="hu">${escapeHtml(t(locale, 'langHu'))}</a>
        <a href="/lang/en" lang="en" hreflang="en">${escapeHtml(t(locale, 'langEn'))}</a>
      </nav>
    </div>
  </header>
  <main class="wrap" id="content" tabindex="-1">
    ${flashHtml}
    ${body}
  </main>
  <footer class="site-footer">
    <div class="wrap">
      <p>${escapeHtml(t(locale, 'footerNote'))}</p>
      <p>${escapeHtml(t(locale, 'controller'))}: ${escapeHtml(config.controllerName)} ${escapeHtml(t(locale, 'privacyContact'))}: <a href="mailto:${escapeHtml(config.privacyContact)}">${escapeHtml(config.privacyContact)}</a></p>
    </div>
  </footer>
  <script src="/js/app.js" defer></script>
  ${agentation}
</body>
</html>`;
}

function paperRow(locale, paper, heading = 'h2') {
  const example = paper.is_example ? ` · ${escapeHtml(t(locale, 'exampleBadge'))}` : '';
  const date = paper.published_at ? ` · ${escapeHtml(formatDate(paper.published_at))}` : '';
  const field = paper.academic_field ? ` · ${escapeHtml(paper.academic_field)}` : '';
  const abstract = paper.abstract
    ? `<p>${escapeHtml(paper.abstract).slice(0, 240)}${paper.abstract.length > 240 ? '…' : ''}</p>`
    : '';
  return `<li class="paper-row">
    <${heading}><a href="/papers/${escapeHtml(paper.public_id)}">${escapeHtml(paper.title)}</a></${heading}>
    <p class="meta">${escapeHtml(authorList(paper).join(', '))}${field}${date}${example}</p>
    ${abstract}
  </li>`;
}

function paperList(locale, papers, heading = 'h2') {
  if (!papers.length) return `<p>${escapeHtml(t(locale, 'noPapers'))}</p>`;
  return `<ul class="paper-list">${papers.map((paper) => paperRow(locale, paper, heading)).join('')}</ul>`;
}

function scoreTable(locale, result) {
  if (!result) return `<p>${escapeHtml(t(locale, 'screeningPending'))}</p>`;
  return `<table class="scores">
    <caption class="visually-hidden">${escapeHtml(t(locale, 'scoresTitle'))}</caption>
    <tbody>
      <tr><th scope="row">${escapeHtml(t(locale, 'scoreCitation'))}</th><td>${escapeHtml(result.citation_accuracy)}</td></tr>
      <tr><th scope="row">${escapeHtml(t(locale, 'scoreOriginality'))}</th><td>${escapeHtml(result.originality)}</td></tr>
      <tr><th scope="row">${escapeHtml(t(locale, 'scoreMethodology'))}</th><td>${escapeHtml(result.methodology)}</td></tr>
      <tr><th scope="row">${escapeHtml(t(locale, 'scoreOverall'))}</th><td>${escapeHtml(result.overall)}</td></tr>
    </tbody>
  </table>
  <p class="meta">${escapeHtml(t(locale, 'scoreNote'))}</p>`;
}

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

function doiHref(doi) {
  const raw = textOrEmpty(doi);
  if (!raw) return '';
  const stripped = raw.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
  if (!/^10\.\d{4,9}\/\S+$/i.test(stripped)) return '';
  return `https://doi.org/${stripped}`;
}

function citationStatusKey(citation) {
  if (citation && (citation.retracted === true || citation.retracted === 1 || citation.retracted === '1')) {
    return 'retracted';
  }
  const status = String((citation && citation.status) || '')
    .trim()
    .toLowerCase();
  switch (status) {
    case 'checked':
    case 'verified':
      return 'verified';
    case 'unchecked':
      return 'unchecked';
    case 'problem':
    case 'invalid':
      return 'invalid';
    case 'retracted':
      return 'retracted';
    case '':
      return '';
    default:
      return status;
  }
}

function citationStatusLabel(locale, citation) {
  const key = citationStatusKey(citation);
  switch (key) {
    case 'verified':
      return t(locale, 'citationStatusVerified');
    case 'unchecked':
      return t(locale, 'citationStatusUnchecked');
    case 'invalid':
      return t(locale, 'citationStatusInvalid');
    case 'retracted':
      return t(locale, 'citationStatusRetracted');
    case '':
      return '';
    default:
      return key;
  }
}

const KNOWN_CITATION_REASONS = [
  {
    key: 'citationReasonNoCopy',
    aliases: [
      'no permitted copy',
      'no permitted copy of the cited work was available',
      'a hivatkozott munka engedélyezett példánya nem volt elérhető',
      'a hivatkozott munka engedélyezett példánya nem volt elérhető.',
    ],
  },
  {
    key: 'citationReasonNotFound',
    aliases: [
      'cited work not found in openalex or crossref, and no permitted copy was available',
      'a hivatkozott munka nem található az openalex vagy a crossref adatbázisban, és engedélyezett példány sem volt elérhető',
      'a hivatkozott munka nem található az openalex vagy a crossref adatbázisban, és engedélyezett példány sem volt elérhető.',
    ],
  },
];

function localizeCitationReason(locale, reason) {
  const raw = textOrEmpty(reason);
  if (!raw) return '';
  const normalized = raw.toLowerCase().replace(/\s+/g, ' ').replace(/[.]+$/, '');
  for (const entry of KNOWN_CITATION_REASONS) {
    if (entry.aliases.some((alias) => alias.replace(/[.]+$/, '') === normalized)) {
      return t(locale, entry.key);
    }
  }
  return raw;
}

function analysisVisibilityNotice(locale, kind) {
  const key =
    kind === 'submit'
      ? 'analysisVisibilityNoticeSubmit'
      : kind === 'publicMade'
        ? 'analysisVisibilityNoticePublicMade'
        : 'analysisVisibilityNoticePublic';
  return `<aside class="notice" role="note"><p>${escapeHtml(t(locale, key))}</p></aside>`;
}

function doiDeclarationFields(locale, { doi = '', choice = '', fieldId = 'doi' } = {}) {
  const selected = choice || (doi ? 'has' : '');
  return `<fieldset class="doi-declaration" data-doi-declaration>
          <legend>${escapeHtml(t(locale, 'doiDeclarationLegend'))}</legend>
          <p class="hint">${escapeHtml(t(locale, 'doiDeclarationLead'))}</p>
          <label class="check"><input type="radio" name="doi_choice" value="has" required${selected === 'has' ? ' checked' : ''}> ${escapeHtml(t(locale, 'doiChoiceHas'))}</label>
          <div class="field" data-doi-field>
            <label for="${escapeHtml(fieldId)}">${escapeHtml(t(locale, 'paperDoiRequired'))}</label>
            <input id="${escapeHtml(fieldId)}" name="doi" value="${escapeHtml(doi)}" inputmode="text" autocomplete="off">
          </div>
          <label class="check"><input type="radio" name="doi_choice" value="none" required${selected === 'none' ? ' checked' : ''}> ${escapeHtml(t(locale, 'doiChoiceNone'))}</label>
          <label class="check" data-zenodo-consent><input type="checkbox" name="consent_zenodo" value="1"> ${escapeHtml(t(locale, 'consentZenodo'))}</label>
        </fieldset>`;
}

function processDiagram(locale) {
  const steps = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
    n,
    title: t(locale, `processStep${n}Title`),
    text: t(locale, `processStep${n}Text`),
    note: n === 6 ? t(locale, 'processStep6Note') : '',
  }));
  const items = steps
    .map(
      (step, index) => `<li class="process-step">
        <span class="process-index" aria-hidden="true">${step.n}</span>
        <div>
          <h3>${escapeHtml(step.title)}</h3>
          <p>${escapeHtml(step.text)}</p>
          ${step.note ? `<p class="process-note" role="note">${escapeHtml(step.note)}</p>` : ''}
        </div>
        ${index < steps.length - 1 ? '<span class="process-rule" aria-hidden="true"></span>' : ''}
      </li>`
    )
    .join('');
  return `<section class="process" aria-labelledby="process-title">
    <h2 id="process-title">${escapeHtml(t(locale, 'processTitle'))}</h2>
    <p class="meta">${escapeHtml(t(locale, 'processLead'))}</p>
    <ol class="process-list">${items}</ol>
  </section>`;
}

function citationItem(locale, citation, index) {
  const item = citation && typeof citation === 'object' ? citation : {};
  const number = item.n != null && item.n !== '' ? item.n : index + 1;
  const reference = textOrEmpty(item.reference);
  const status = citationStatusLabel(locale, item);
  const href = doiHref(item.doi);
  const doiText = textOrEmpty(item.doi);
  const reason = localizeCitationReason(locale, item.reason);
  const modelNote = textOrEmpty(item.model_note) || textOrEmpty(item.note);
  const badge = status
    ? `<span class="status-badge status-${escapeHtml(citationStatusKey(item) || 'unknown')}">${escapeHtml(status)}</span>`
    : '';
  const doiHtml = href
    ? `<p>${escapeHtml(t(locale, 'doiLabel'))}: <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(doiText || href)}</a></p>`
    : doiText
      ? `<p>${escapeHtml(t(locale, 'doiLabel'))}: ${escapeHtml(doiText)}</p>`
      : '';
  return `<li class="citation-item">
    <p>${badge}${badge ? ' ' : ''}<span class="citation-n">${escapeHtml(number)}.</span> ${escapeHtml(reference)}</p>
    ${doiHtml}
    ${reason ? `<p>${escapeHtml(t(locale, 'citationReason'))}: ${escapeHtml(reason)}</p>` : ''}
    ${modelNote ? `<p>${escapeHtml(t(locale, 'citationModelNote'))}: ${escapeHtml(modelNote)}</p>` : ''}
  </li>`;
}

function modelAnalysis(locale, run) {
  const item = run && typeof run === 'object' ? run : {};
  const findings = parseFindings(item.findings_json);
  const summary = textOrEmpty(findings.summary);
  const originalityNote = textOrEmpty(findings.originality_note);
  const methodologyNote = textOrEmpty(findings.methodology_note);
  const concerns = Array.isArray(findings.concerns) ? findings.concerns.map(textOrEmpty).filter(Boolean) : [];
  const citations = Array.isArray(findings.citations) ? findings.citations : [];
  const scores = `${escapeHtml(t(locale, 'scoreCitation'))}: ${escapeHtml(item.citation_accuracy)} · ${escapeHtml(t(locale, 'scoreOriginality'))}: ${escapeHtml(item.originality)} · ${escapeHtml(t(locale, 'scoreMethodology'))}: ${escapeHtml(item.methodology)}`;
  return `<article class="model-analysis">
    <h3>${escapeHtml(item.model_name || '')}</h3>
    <p class="meta">${scores}</p>
    ${summary ? `<h4>${escapeHtml(t(locale, 'analysisSummary'))}</h4><p>${escapeHtml(summary)}</p>` : ''}
    ${originalityNote ? `<h4>${escapeHtml(t(locale, 'analysisOriginalityNote'))}</h4><p>${escapeHtml(originalityNote)}</p>` : ''}
    ${methodologyNote ? `<h4>${escapeHtml(t(locale, 'analysisMethodologyNote'))}</h4><p>${escapeHtml(methodologyNote)}</p>` : ''}
    ${
      concerns.length
        ? `<h4>${escapeHtml(t(locale, 'analysisConcerns'))}</h4><ul class="concern-list">${concerns
            .map((concern) => `<li>${escapeHtml(concern)}</li>`)
            .join('')}</ul>`
        : ''
    }
    ${
      citations.length
        ? `<details class="citation-breakdown">
            <summary>${escapeHtml(t(locale, 'analysisCitations'))}</summary>
            <ul class="citation-list">${citations.map((citation, index) => citationItem(locale, citation, index)).join('')}</ul>
          </details>`
        : ''
    }
  </article>`;
}

function httpHref(url) {
  const raw = textOrEmpty(url);
  if (!/^https?:\/\//i.test(raw)) return '';
  return raw;
}

function citationCheckerStatusKey(status) {
  switch (String(status || '').trim().toUpperCase()) {
    case 'CORRECT':
      return 'correct';
    case 'MINOR_INCONSISTENCY':
      return 'minor';
    case 'MAJOR_INCONSISTENCY':
      return 'major';
    case 'SKIPPED':
      return 'skipped';
    case 'ACCEPTED_PRACTICE':
      return 'accepted';
    case 'CASE_LAW_UNINDEXED':
      return 'unindexed';
    default:
      return 'unknown';
  }
}

function citationCheckerStatusLabel(locale, status) {
  switch (citationCheckerStatusKey(status)) {
    case 'correct':
      return t(locale, 'citationCheckerStatusCorrect');
    case 'minor':
      return t(locale, 'citationCheckerStatusMinor');
    case 'major':
      return t(locale, 'citationCheckerStatusMajor');
    case 'skipped':
      return t(locale, 'citationCheckerStatusSkipped');
    case 'accepted':
      return t(locale, 'citationCheckerStatusAccepted');
    case 'unindexed':
      return t(locale, 'citationCheckerStatusCaseLawUnindexed');
    default:
      return textOrEmpty(status);
  }
}

function claimVerdictKey(verdict) {
  switch (String(verdict || '').trim().toUpperCase()) {
    case 'SUPPORTED':
      return 'supported';
    case 'INCONCLUSIVE':
      return 'inconclusive';
    case 'NO_FULLTEXT':
      return 'no_fulltext';
    default:
      return 'unknown';
  }
}

function claimVerdictLabel(locale, verdict) {
  switch (claimVerdictKey(verdict)) {
    case 'supported':
      return t(locale, 'citationCheckerVerdictSupported');
    case 'inconclusive':
      return t(locale, 'citationCheckerVerdictInconclusive');
    case 'no_fulltext':
      return t(locale, 'citationCheckerVerdictNoFulltext');
    default:
      return textOrEmpty(verdict);
  }
}

function citationCheckerFromRuns(runs) {
  for (const run of runs || []) {
    const findings = parseFindings(run && run.findings_json);
    if (findings.citation_checker && typeof findings.citation_checker === 'object') {
      return findings.citation_checker;
    }
  }
  return null;
}

function citationCheckerSection(locale, citationChecker, options = {}) {
  if (!citationChecker || typeof citationChecker !== 'object') return '';
  const status = String(citationChecker.status || '').trim().toLowerCase();
  if (!status || status === 'skipped') return '';
  if (status === 'failed') {
    return `<section class="citation-checker">
      <h3>${escapeHtml(t(locale, 'citationCheckerTitle'))}</h3>
      <p class="meta">${escapeHtml(t(locale, 'citationCheckerFailed'))}</p>
    </section>`;
  }
  if (status !== 'ok') return '';
  const summary = citationChecker.summary && typeof citationChecker.summary === 'object' ? citationChecker.summary : {};
  const refs = summary.references && typeof summary.references === 'object' ? summary.references : {};
  const claims = summary.claims && typeof summary.claims === 'object' ? summary.claims : {};
  const references = Array.isArray(citationChecker.references) ? citationChecker.references : [];
  const claimRows = Array.isArray(citationChecker.claims) ? citationChecker.claims : [];
  const referenceItems = references
    .map((item) => {
      const row = item && typeof item === 'object' ? item : {};
      const badge = citationCheckerStatusLabel(locale, row.status);
      const title = textOrEmpty(row.title) || textOrEmpty(row.id);
      const source = textOrEmpty(row.matched_source);
      const urls = Array.isArray(row.urls) ? row.urls.map(textOrEmpty).filter(Boolean) : [];
      const discrepancies = Array.isArray(row.discrepancies) ? row.discrepancies.map(textOrEmpty).filter(Boolean) : [];
      const urlHtml = urls
        .map((url) => {
          const href = httpHref(url);
          return href
            ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`
            : escapeHtml(url);
        })
        .join(', ');
      return `<li class="citation-item">
        <p><span class="status-badge status-${escapeHtml(citationCheckerStatusKey(row.status))}">${escapeHtml(badge)}</span> ${escapeHtml(title)}</p>
        ${row.id ? `<p class="meta">${escapeHtml(t(locale, 'citationCheckerRefId'))}: ${escapeHtml(row.id)}</p>` : ''}
        ${row.authors || row.year ? `<p class="meta">${escapeHtml([textOrEmpty(row.authors), row.year].filter(Boolean).join(' · '))}</p>` : ''}
        ${source ? `<p>${escapeHtml(t(locale, 'citationCheckerMatchedSource'))}: ${escapeHtml(source)}</p>` : ''}
        ${urlHtml ? `<p>${escapeHtml(t(locale, 'citationCheckerUrls'))}: ${urlHtml}</p>` : ''}
        ${
          discrepancies.length
            ? `<p>${escapeHtml(t(locale, 'citationCheckerDiscrepancies'))}: ${discrepancies.map((entry) => escapeHtml(entry)).join('; ')}</p>`
            : ''
        }
      </li>`;
    })
    .join('');
  const claimItems = claimRows
    .map((item) => {
      const row = item && typeof item === 'object' ? item : {};
      const evidence = Array.isArray(row.evidence) ? row.evidence.map(textOrEmpty).filter(Boolean) : [];
      return `<li class="citation-item">
        <p><span class="status-badge status-${escapeHtml(claimVerdictKey(row.verdict))}">${escapeHtml(claimVerdictLabel(locale, row.verdict))}</span> ${escapeHtml(textOrEmpty(row.claim))}</p>
        ${row.ref_id ? `<p class="meta">${escapeHtml(t(locale, 'citationCheckerRefId'))}: ${escapeHtml(row.ref_id)}</p>` : ''}
        ${row.rationale ? `<p>${escapeHtml(t(locale, 'citationCheckerRationale'))}: ${escapeHtml(row.rationale)}</p>` : ''}
        ${
          evidence.length
            ? `<p>${escapeHtml(t(locale, 'citationCheckerEvidence'))}:</p><ul class="concern-list">${evidence
                .map((quote) => `<li>${escapeHtml(quote)}</li>`)
                .join('')}</ul>`
            : ''
        }
      </li>`;
    })
    .join('');
  return `<section class="citation-checker">
    <h3>${escapeHtml(t(locale, 'citationCheckerTitle'))}</h3>
    <p class="meta">${escapeHtml(t(locale, options.publicView ? 'citationCheckerNotePublic' : 'citationCheckerNote'))}</p>
    <dl class="citation-checker-metrics">
      <div><dt>${escapeHtml(t(locale, 'citationCheckerRefsChecked'))}</dt><dd>${escapeHtml(refs.checked || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerStatusCorrect'))}</dt><dd>${escapeHtml(refs.correct || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerStatusMinor'))}</dt><dd>${escapeHtml(refs.minor || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerStatusMajor'))}</dt><dd>${escapeHtml(refs.major || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerStatusSkipped'))}</dt><dd>${escapeHtml(refs.skipped || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerStatusAccepted'))}</dt><dd>${escapeHtml(refs.accepted_practice || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerStatusCaseLawUnindexed'))}</dt><dd>${escapeHtml(refs.case_law_unindexed || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerClaimsChecked'))}</dt><dd>${escapeHtml(claims.checked || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerVerdictSupported'))}</dt><dd>${escapeHtml(claims.supported || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerVerdictInconclusive'))}</dt><dd>${escapeHtml(claims.inconclusive || 0)}</dd></div>
      <div><dt>${escapeHtml(t(locale, 'citationCheckerVerdictNoFulltext'))}</dt><dd>${escapeHtml(claims.no_fulltext || 0)}</dd></div>
    </dl>
    ${
      references.length
        ? `<h4>${escapeHtml(t(locale, 'citationCheckerReferences'))}</h4><ul class="citation-list">${referenceItems}</ul>`
        : ''
    }
    ${
      claimRows.length
        ? `<h4>${escapeHtml(t(locale, 'citationCheckerClaims'))}</h4><ul class="citation-list">${claimItems}</ul>`
        : ''
    }
  </section>`;
}

function detailedAnalysis(locale, runs, citationChecker, options = {}) {
  const checker = citationChecker || citationCheckerFromRuns(runs);
  const checkerHtml = citationCheckerSection(locale, checker, options);
  if ((!runs || !runs.length) && !checkerHtml) return '';
  const titleKey = options.publicView ? 'detailedAnalysisTitlePublic' : 'detailedAnalysisTitle';
  const noteKey = options.publicView ? 'detailedAnalysisNotePublic' : 'detailedAnalysisNote';
  return `<section class="author-analysis">
    <h2>${escapeHtml(t(locale, titleKey))}</h2>
    <p class="meta">${escapeHtml(t(locale, noteKey))}</p>
    ${checkerHtml}
    ${(runs || []).map((run) => modelAnalysis(locale, run)).join('')}
  </section>`;
}

module.exports = {
  layout,
  paperRow,
  paperList,
  scoreTable,
  statusLabel,
  escapeHtml,
  parseFindings,
  detailedAnalysis,
  analysisVisibilityNotice,
  doiDeclarationFields,
  processDiagram,
  localizeCitationReason,
  citationCheckerSection,
  citationCheckerFromRuns,
};
