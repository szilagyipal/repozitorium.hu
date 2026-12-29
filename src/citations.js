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

function cleanDoi(value) {
  return String(value || '')
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
}

function originalPublication(paper) {
  const citation = String(paper.source_citation || '').trim();
  const url = String(paper.source_url || '').trim();
  const doi = cleanDoi(paper.doi);
  if (!citation && !url && !doi) return '';
  const parts = [];
  if (citation) parts.push(citation.replace(/[.\s]+$/, ''));
  else if (url) parts.push(url);
  if (doi && !(citation && citation.toLowerCase().includes(doi.toLowerCase()))) {
    parts.push(`https://doi.org/${doi}`);
  }
  if (url && citation && !citation.includes(url)) parts.push(url);
  return parts.join('. ');
}

function suggestedCitation(config, paper, locale = 'hu') {
  const authors = authorList(paper).join(', ');
  const year = yearOf(paper);
  const url = paperUrl(config, paper);
  const doi = cleanDoi(paper.doi);
  const original = originalPublication(paper);
  const repoLine =
    locale === 'en' ? `Available at repozitorium.hu: ${url}` : `Elérhető: repozitorium.hu: ${url}`;
  if (original) {
    const doiBit = doi && !original.toLowerCase().includes(doi.toLowerCase()) ? ` https://doi.org/${doi}` : '';
    return `${original}. ${repoLine}${doiBit}`;
  }
  const doiBit = doi ? ` https://doi.org/${doi}` : '';
  return `${authors}, ${paper.title} (${year}). repozitorium.hu. ${url}${doiBit}`;
}

function bibtex(config, paper) {
  const authors = authorList(paper).join(' and ');
  const year = yearOf(paper);
  const key = `${(authorList(paper)[0] || 'author').split(' ').pop()}${year}`;
  const doi = cleanDoi(paper.doi);
  const original = originalPublication(paper);
  const doiLine = doi ? `  doi = {${doi}},\n` : '';
  const journalLine = paper.source_citation ? `  journal = {${String(paper.source_citation).replace(/[{}]/g, '')}},\n` : '';
  const howLine = paper.source_url ? `  howpublished = {${paper.source_url}},\n` : `  howpublished = {repozitorium.hu},\n`;
  const note = original
    ? `Original publication: ${original}. Available at repozitorium.hu: ${paperUrl(config, paper)}`
    : 'repozitorium.hu';
  return `@unpublished{${key},
  author = {${authors}},
  title = {${paper.title}},
  year = {${year}},
${journalLine}${howLine}  note = {${note}},
  url = {${paperUrl(config, paper)}},
${doiLine}}
`;
}

function ris(config, paper) {
  const lines = ['TY  - UNPB', `TI  - ${paper.title}`];
  for (const author of authorList(paper)) lines.push(`AU  - ${author}`);
  lines.push(`PY  - ${yearOf(paper)}`);
  lines.push(`UR  - ${paperUrl(config, paper)}`);
  if (paper.doi) lines.push(`DO  - ${cleanDoi(paper.doi)}`);
  if (paper.source_citation) lines.push(`JO  - ${paper.source_citation}`);
  if (paper.source_url) lines.push(`L2  - ${paper.source_url}`);
  const original = originalPublication(paper);
  if (original) {
    lines.push(`N1  - Original publication: ${original}. Available at repozitorium.hu: ${paperUrl(config, paper)}`);
  }
  lines.push('PB  - repozitorium.hu');
  lines.push('ER  - ');
  return `${lines.join('\n')}\n`;
}

function endnote(config, paper) {
  const lines = ['%0 Unpublished Work', `%T ${paper.title}`];
  for (const author of authorList(paper)) lines.push(`%A ${author}`);
  lines.push(`%D ${yearOf(paper)}`);
  lines.push(`%U ${paperUrl(config, paper)}`);
  if (paper.doi) lines.push(`%R ${cleanDoi(paper.doi)}`);
  if (paper.source_citation) lines.push(`%J ${paper.source_citation}`);
  if (paper.source_url) lines.push(`%Z ${paper.source_url}`);
  const original = originalPublication(paper);
  if (original) {
    lines.push(`%X Original publication: ${original}. Available at repozitorium.hu: ${paperUrl(config, paper)}`);
  }
  lines.push('%I repozitorium.hu');
  return `${lines.join('\n')}\n`;
}

function citationMetaTags(config, paper) {
  const url = paperUrl(config, paper);
  const pdf = `${url}/file`;
  const tags = [
    ['citation_title', paper.title],
    ['citation_publication_date', formatDate(paper.published_at || paper.created_at).replace(/-/g, '/')],
    ['citation_pdf_url', pdf],
    ['citation_abstract_html_url', url],
    ['citation_language', paper.paper_language || ''],
    ['citation_keywords', paper.keywords || ''],
    ['citation_publisher', 'repozitorium.hu'],
  ];
  for (const author of authorList(paper)) tags.push(['citation_author', author]);
  const doi = cleanDoi(paper.doi);
  if (doi) tags.push(['citation_doi', doi]);
  if (paper.source_citation) tags.push(['citation_journal_title', paper.source_citation]);
  const escape = (value) =>
    String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;');
  const highwire = tags
    .filter(([, value]) => value)
    .map(([name, value]) => `  <meta name="${name}" content="${escape(value)}">`)
    .join('\n');
  const dc = [
    `  <meta name="DC.title" content="${escape(paper.title)}">`,
    ...authorList(paper).map((author) => `  <meta name="DC.creator" content="${escape(author)}">`),
    `  <meta name="DC.description" content="${escape(paper.abstract)}">`,
    `  <meta name="DC.identifier" content="${escape(url)}">`,
    doi ? `  <meta name="DC.identifier" content="https://doi.org/${escape(doi)}">` : '',
    `  <meta name="DC.date" content="${escape(formatDate(paper.published_at || paper.created_at))}">`,
    `  <meta name="DC.rights" content="CC BY 4.0">`,
  ]
    .filter(Boolean)
    .join('\n');
  return `${highwire}\n${dc}`;
}

module.exports = {
  authorList,
  suggestedCitation,
  bibtex,
  ris,
  endnote,
  paperUrl,
  formatDate,
  originalPublication,
  citationMetaTags,
  cleanDoi,
};
