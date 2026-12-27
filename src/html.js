'use strict';

const { t } = require('./i18n');
const { escapeHtml } = require('./legal');
const { authorList } = require('./citations');

function statusLabel(locale, status) {
  const map = {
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

  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · ${escapeHtml(t(locale, 'siteName'))}</title>
  <link rel="stylesheet" href="/css/app.css">
</head>
<body>
  ${preview}
  <header class="site-header">
    <div class="wrap header-row">
      <a class="wordmark" href="/">${escapeHtml(t(locale, 'siteName'))}</a>
      <nav class="nav" aria-label="${escapeHtml(t(locale, 'siteName'))}">
        <a href="/">${escapeHtml(t(locale, 'navHome'))}</a>
        <a href="/papers">${escapeHtml(t(locale, 'navPapers'))}</a>
        <a href="/submit">${escapeHtml(t(locale, 'navSubmit'))}</a>
        <a href="/privacy">${escapeHtml(t(locale, 'navPrivacy'))}</a>
        ${accountLinks}
        <a href="/lang/hu" lang="hu">${escapeHtml(t(locale, 'langHu'))}</a>
        <a href="/lang/en" lang="en">${escapeHtml(t(locale, 'langEn'))}</a>
      </nav>
    </div>
  </header>
  <main class="wrap">
    ${flashHtml}
    ${body}
  </main>
  <footer class="site-footer">
    <div class="wrap">
      <p>${escapeHtml(t(locale, 'footerNote'))}</p>
      <p>${escapeHtml(t(locale, 'controller'))}: ${escapeHtml(config.controllerName)} ${escapeHtml(t(locale, 'privacyContact'))}: <a href="mailto:${escapeHtml(config.privacyContact)}">${escapeHtml(config.privacyContact)}</a></p>
    </div>
  </footer>
</body>
</html>`;
}

function paperCard(locale, paper) {
  const example = paper.is_example ? `<span class="badge">${escapeHtml(t(locale, 'exampleBadge'))}</span>` : '';
  return `<article class="card">
    <h3><a href="/papers/${escapeHtml(paper.public_id)}">${escapeHtml(paper.title)}</a> ${example}</h3>
    <p class="meta">${escapeHtml(authorList(paper).join(', '))}</p>
    <p>${escapeHtml(paper.abstract).slice(0, 280)}${paper.abstract.length > 280 ? '…' : ''}</p>
  </article>`;
}

function scoreTable(locale, result) {
  if (!result) return `<p>${escapeHtml(t(locale, 'screeningPending'))}</p>`;
  return `<table class="scores">
    <tbody>
      <tr><th>${escapeHtml(t(locale, 'scoreCitation'))}</th><td>${escapeHtml(result.citation_accuracy)}</td></tr>
      <tr><th>${escapeHtml(t(locale, 'scoreOriginality'))}</th><td>${escapeHtml(result.originality)}</td></tr>
      <tr><th>${escapeHtml(t(locale, 'scoreMethodology'))}</th><td>${escapeHtml(result.methodology)}</td></tr>
      <tr><th>${escapeHtml(t(locale, 'scoreOverall'))}</th><td>${escapeHtml(result.overall)}</td></tr>
    </tbody>
  </table>
  <p>${escapeHtml(t(locale, 'scoreExplain'))}</p>
  <p>${escapeHtml(t(locale, 'aiDisclaimer'))}</p>
  <p>${escapeHtml(t(locale, 'uncheckedNote'))}</p>`;
}

module.exports = { layout, paperCard, scoreTable, statusLabel, escapeHtml };
