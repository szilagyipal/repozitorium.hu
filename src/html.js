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

function layout({ locale, title, user, config, csrf, body, flash }) {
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

module.exports = { layout, paperRow, paperList, scoreTable, statusLabel, escapeHtml };
