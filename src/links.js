'use strict';

const { escapeHtml } = require('./legal');

function isExternalHref(href, appUrl) {
  const value = String(href || '').trim();
  if (!/^https?:\/\//i.test(value)) return false;
  if (!appUrl) return true;
  try {
    return new URL(value).origin !== new URL(appUrl).origin;
  } catch {
    return true;
  }
}

function newTabAttrs(href, forceNewTab = false, appUrl) {
  if (forceNewTab || isExternalHref(href, appUrl)) {
    return ' target="_blank" rel="noopener noreferrer"';
  }
  return '';
}

function anchor(href, text, options = {}) {
  const className = options.className ? ` class="${escapeHtml(options.className)}"` : '';
  const safeHref = escapeHtml(href);
  const label = options.rawHtml ? String(text) : escapeHtml(text);
  return `<a${className} href="${safeHref}"${newTabAttrs(href, Boolean(options.newTab), options.appUrl)}>${label}</a>`;
}

function linkifyEscaped(escapedText, appUrl) {
  return String(escapedText).replace(/https?:\/\/[^\s<]+/gi, (url) => {
    const trimmed = url.replace(/[),.;]+$/g, '');
    const trailing = url.slice(trimmed.length);
    return `${anchor(trimmed, trimmed, { appUrl })}${trailing}`;
  });
}

module.exports = { isExternalHref, newTabAttrs, anchor, linkifyEscaped };
