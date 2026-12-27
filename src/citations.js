'use strict';

function authorList(paper) {
  const authors = Array.isArray(paper.authors_json)
    ? paper.authors_json
    : JSON.parse(paper.authors_json || '[]');
  return authors;
}

function formatDate(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toISOString().slice(0, 10);
}

function yearOf(paper) {
  return formatDate(paper.published_at || paper.created_at).slice(0, 4);
}

function paperUrl(config, paper) {
  return `${config.appUrl.replace(/\/$/, '')}/papers/${paper.public_id}`;
}

function suggestedCitation(config, paper) {
  const authors = authorList(paper).join(', ');
  const year = yearOf(paper);
  const url = paperUrl(config, paper);
  const doi = paper.doi ? ` https://doi.org/${paper.doi.replace(/^https?:\/\/doi.org\//, '')}` : '';
  return `${authors}, ${paper.title} (${year}). repozitorium.hu. ${url}${doi}`;
}

function bibtex(config, paper) {
  const authors = authorList(paper).join(' and ');
  const year = yearOf(paper);
  const key = `${(authorList(paper)[0] || 'author').split(' ').pop()}${year}`;
  const doiLine = paper.doi ? `  doi = {${paper.doi.replace(/^https?:\/\/doi.org\//, '')}},\n` : '';
  return `@unpublished{${key},
  author = {${authors}},
  title = {${paper.title}},
  year = {${year}},
  note = {repozitorium.hu},
  url = {${paperUrl(config, paper)}},
${doiLine}}
`;
}

function ris(config, paper) {
  const lines = ['TY  - UNPB', `TI  - ${paper.title}`];
  for (const author of authorList(paper)) lines.push(`AU  - ${author}`);
  lines.push(`PY  - ${yearOf(paper)}`);
  lines.push(`UR  - ${paperUrl(config, paper)}`);
  if (paper.doi) lines.push(`DO  - ${paper.doi.replace(/^https?:\/\/doi.org\//, '')}`);
  lines.push('PB  - repozitorium.hu');
  lines.push('ER  - ');
  return `${lines.join('\n')}\n`;
}

function endnote(config, paper) {
  const lines = ['%0 Unpublished Work', `%T ${paper.title}`];
  for (const author of authorList(paper)) lines.push(`%A ${author}`);
  lines.push(`%D ${yearOf(paper)}`);
  lines.push(`%U ${paperUrl(config, paper)}`);
  if (paper.doi) lines.push(`%R ${paper.doi.replace(/^https?:\/\/doi.org\//, '')}`);
  lines.push('%I repozitorium.hu');
  return `${lines.join('\n')}\n`;
}

module.exports = { authorList, suggestedCitation, bibtex, ris, endnote, paperUrl, formatDate };
