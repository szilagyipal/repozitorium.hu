'use strict';

const fs = require('fs');

function readLegal(config, kind, locale) {
  const map = {
    privacy: locale === 'en' ? config.legal.privacyNoticeEnPath : config.legal.privacyNoticeHuPath,
    consent: locale === 'en' ? config.legal.consentEnPath : config.legal.consentHuPath,
  };
  const filePath = map[kind];
  if (!filePath || !fs.existsSync(filePath)) {
    return {
      missing: true,
      version: kind === 'privacy' ? config.legal.privacyNoticeVersion : config.legal.consentVersion,
      markdown: '',
    };
  }
  return {
    missing: false,
    version: kind === 'privacy' ? config.legal.privacyNoticeVersion : config.legal.consentVersion,
    markdown: fs.readFileSync(filePath, 'utf8'),
  };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderMarkdown(markdown) {
  const lines = String(markdown).replaceAll('\r\n', '\n').split('\n');
  const html = [];
  let inList = false;
  let inQuote = false;

  function closeList() {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  }
  function closeQuote() {
    if (inQuote) {
      html.push('</blockquote>');
      inQuote = false;
    }
  }

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      closeList();
      closeQuote();
      continue;
    }
    if (line.startsWith('> ')) {
      closeList();
      if (!inQuote) {
        html.push('<blockquote>');
        inQuote = true;
      }
      html.push(`<p>${inline(line.slice(2))}</p>`);
      continue;
    }
    closeQuote();
    if (line.startsWith('# ')) {
      closeList();
      html.push(`<h1>${inline(line.slice(2))}</h1>`);
      continue;
    }
    if (line.startsWith('## ')) {
      closeList();
      html.push(`<h2>${inline(line.slice(3))}</h2>`);
      continue;
    }
    if (line.startsWith('- ')) {
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${inline(line.slice(2))}</li>`);
      continue;
    }
    closeList();
    html.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  closeQuote();
  return html.join('\n');
}

function inline(text) {
  return escapeHtml(text)
    .replaceAll(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replaceAll(/`([^`]+)`/g, '<code>$1</code>');
}

module.exports = { readLegal, renderMarkdown, escapeHtml };
