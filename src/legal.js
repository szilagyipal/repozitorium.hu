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

function leadingIndent(line) {
  const match = String(line).match(/^[ \t]*/);
  return match[0].replaceAll('\t', '  ').length;
}

function listMarker(line) {
  const match = String(line).match(/^([ \t]*)([-*]|\d+\.)[ \t]+(.*)$/);
  if (!match) return null;
  return {
    indent: match[1].replaceAll('\t', '  ').length,
    ordered: /^\d+\.$/.test(match[2]),
    text: match[3],
  };
}

function isTableSeparator(line) {
  return /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

function isTableRow(line) {
  const trimmed = String(line).trim();
  return trimmed.includes('|') && !isTableSeparator(trimmed);
}

function splitTableRow(line) {
  let text = String(line).trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|')) text = text.slice(0, -1);
  return text.split('|').map((cell) => cell.trim());
}

function renderMarkdown(markdown) {
  const lines = String(markdown).replaceAll('\r\n', '\n').split('\n');
  const html = [];
  const listStack = [];
  let inQuote = false;

  function closeQuote() {
    if (inQuote) {
      html.push('</blockquote>');
      inQuote = false;
    }
  }

  function closeLists(minIndent = -1) {
    while (listStack.length && listStack[listStack.length - 1].indent > minIndent) {
      const top = listStack.pop();
      if (top.openItem) html.push('</li>');
      html.push(top.ordered ? '</ol>' : '</ul>');
    }
  }

  function openList(ordered, indent) {
    html.push(ordered ? '<ol>' : '<ul>');
    listStack.push({ ordered, indent, openItem: false });
  }

  function renderListItem(marker) {
    closeQuote();
    closeLists(marker.indent);
    const current = listStack[listStack.length - 1];
    if (!current || current.indent < marker.indent) {
      openList(marker.ordered, marker.indent);
    } else if (current.ordered !== marker.ordered) {
      if (current.openItem) html.push('</li>');
      html.push(current.ordered ? '</ol>' : '</ul>');
      listStack.pop();
      openList(marker.ordered, marker.indent);
    } else if (current.openItem) {
      html.push('</li>');
      current.openItem = false;
    }
    html.push(`<li>${inline(marker.text)}`);
    listStack[listStack.length - 1].openItem = true;
  }

  function renderTable(start) {
    const header = splitTableRow(lines[start]);
    const rows = [];
    let index = start + 2;
    while (index < lines.length && isTableRow(lines[index]) && lines[index].trim()) {
      rows.push(splitTableRow(lines[index]));
      index += 1;
    }
    html.push('<div class="legal-table-wrap" tabindex="0">');
    html.push('<table>');
    html.push('<thead><tr>');
    for (const cell of header) html.push(`<th>${inline(cell)}</th>`);
    html.push('</tr></thead>');
    html.push('<tbody>');
    for (const row of rows) {
      html.push('<tr>');
      for (let cellIndex = 0; cellIndex < header.length; cellIndex += 1) {
        html.push(`<td>${inline(row[cellIndex] || '')}</td>`);
      }
      html.push('</tr>');
    }
    html.push('</tbody></table></div>');
    return index;
  }

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const line = raw.trimEnd();
    if (!line.trim()) {
      closeLists();
      closeQuote();
      continue;
    }
    const next = index + 1 < lines.length ? lines[index + 1].trimEnd() : '';
    if (isTableRow(line) && isTableSeparator(next)) {
      closeLists();
      closeQuote();
      index = renderTable(index) - 1;
      continue;
    }
    const quote = line.match(/^[ \t]*>[ \t]?(.*)$/);
    if (quote && leadingIndent(line) === 0) {
      closeLists();
      if (!inQuote) {
        html.push('<blockquote>');
        inQuote = true;
      }
      html.push(`<p>${inline(quote[1])}</p>`);
      continue;
    }
    closeQuote();
    if (line.startsWith('# ')) {
      closeLists();
      html.push(`<h1>${inline(line.slice(2))}</h1>`);
      continue;
    }
    if (line.startsWith('## ')) {
      closeLists();
      html.push(`<h2>${inline(line.slice(3))}</h2>`);
      continue;
    }
    const marker = listMarker(line);
    if (marker) {
      renderListItem(marker);
      continue;
    }
    closeLists();
    html.push(`<p>${inline(line.trim())}</p>`);
  }
  closeLists();
  closeQuote();
  return html.join('\n');
}

function markdownHref(raw) {
  const href = String(raw || '').trim();
  if (/^https?:\/\//i.test(href) || href.startsWith('/') || href.startsWith('#') || /^mailto:/i.test(href)) {
    return href;
  }
  return '';
}

function renderMarkdownLink(label, href) {
  const safeHref = markdownHref(href);
  if (!safeHref) return label;
  const external = /^https?:\/\//i.test(safeHref);
  const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
  return `<a href="${safeHref}"${attrs}>${label}</a>`;
}

function inline(text) {
  return escapeHtml(text)
    .replaceAll(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => renderMarkdownLink(label, href.replaceAll('&amp;', '&')))
    .replaceAll(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replaceAll(/`([^`]+)`/g, '<code>$1</code>');
}

module.exports = { readLegal, renderMarkdown, escapeHtml };
