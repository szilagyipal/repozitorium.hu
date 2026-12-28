'use strict';

const { SafeFetchError } = require('./safe-fetch');

const DOI_RE = /\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i;
const ORCID_RE = /\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/i;
const ARXIV_RE = /arxiv\.org\/(?:abs|pdf|html)\/([0-9]+\.[0-9]+)(v\d+)?/i;
const ARXIV_OLD_RE = /arxiv\.org\/(?:abs|pdf)\/([a-z\-]+\/\d{7})/i;
const SSRN_DOI_RE = /\b10\.2139\/ssrn\.(\d+)\b/i;
const SCHOLARLY_USER_AGENT = 'repozitorium.hu/1.0 (mailto:repozitorium@jovogazdasag.eu)';
const BLOCKED_FETCH_STATUSES = new Set([401, 403, 429, 503]);

function decodeCodePoint(code) {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => decodeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => decodeCodePoint(Number(dec)))
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&nbsp;', ' ')
    .trim();
}

function stripTags(value) {
  return decodeEntities(String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
}

function stripScholarlyAbstract(value) {
  let text = String(value || '');
  text = text.replace(/<\/(?:jats:)?(?:p|title|sec|abstract)>/gi, '\n\n');
  text = text.replace(/<(?:jats:)?br\s*\/?>/gi, '\n');
  text = text.replace(/<[^>]+>/g, '');
  text = decodeEntities(text);
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function metaValues(html, keys) {
  const found = [];
  const tags = String(html).match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const name = (tag.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const content = (tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i) || [])[1];
    if (!name || content == null) continue;
    if (keys.some((key) => name.toLowerCase() === key.toLowerCase())) {
      found.push(decodeEntities(content));
    }
  }
  return found.filter(Boolean);
}

function firstMeta(html, keys) {
  return metaValues(html, keys)[0] || '';
}

function extractDoi(value) {
  const match = String(value || '').match(DOI_RE);
  return match ? match[0].replace(/[).,;]+$/, '') : '';
}

function extractSsrnId(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const doiMatch = raw.match(SSRN_DOI_RE);
  if (doiMatch) return doiMatch[1];
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'ssrn.com' || host.endsWith('.ssrn.com')) {
      for (const [key, param] of parsed.searchParams.entries()) {
        if (/^abstract_?id$/i.test(key) && /^\d+$/.test(param)) return param;
      }
      const combined = `${parsed.pathname}${parsed.search}`;
      const abstractEq = combined.match(/(?:^|[/?&])abstract=(\d+)/i);
      if (abstractEq) return abstractEq[1];
    }
  } catch {
    // Fall through to a loose URL match.
  }
  const loose = raw.match(/ssrn\.com\/(?:sol3\/(?:papers|Delivery)\.cfm\?[^#]*abstract_?id=|abstract=)(\d+)/i);
  return loose ? loose[1] : '';
}

function ssrnDoiFromId(id) {
  return id ? `10.2139/ssrn.${id}` : '';
}

function scholarlyContainer(doi, container) {
  const existing = String(container || '').trim();
  if (existing) return existing;
  if (SSRN_DOI_RE.test(String(doi || ''))) return 'SSRN Electronic Journal';
  return '';
}

function looksLikeChallengeResponse(response) {
  if (!response) return false;
  const status = Number(response.status || 0);
  if (BLOCKED_FETCH_STATUSES.has(status)) return true;
  const headers = response.headers || {};
  const mitigated = String(headers['cf-mitigated'] || headers['CF-Mitigated'] || '');
  if (/challenge/i.test(mitigated)) return true;
  const body = response.buffer ? response.buffer.toString('utf8') : String(response.body || '');
  return /cf-browser-verification|challenge-platform|cf-mitigated|Just a moment\.\.\.|Attention Required! \| Cloudflare/i.test(
    body
  );
}

function looksLikePdfUrl(url) {
  return /\.pdf($|[?#])/i.test(url) || /\/pdf(\/|$)/i.test(url);
}

function openAccessPdfUrl(work) {
  const candidates = [
    work && work.best_oa_location && work.best_oa_location.pdf_url,
    work && work.primary_location && work.primary_location.pdf_url,
    work && work.open_access && work.open_access.oa_url,
  ];
  for (const value of candidates) {
    const safe = safeHttpUrl(value);
    if (safe && looksLikePdfUrl(safe)) return safe;
  }
  const direct =
    (work && work.best_oa_location && work.best_oa_location.pdf_url) ||
    (work && work.primary_location && work.primary_location.pdf_url) ||
    '';
  return safeHttpUrl(direct);
}

function extractOrcid(value) {
  const match = String(value || '').match(ORCID_RE);
  return match ? match[0] : '';
}

function extractArxivId(value) {
  const modern = String(value || '').match(ARXIV_RE);
  if (modern) return modern[1];
  const older = String(value || '').match(ARXIV_OLD_RE);
  return older ? older[1] : '';
}

function yearFrom(value) {
  const match = String(value || '').match(/\b(19|20)\d{2}\b/);
  return match ? match[0] : '';
}

function unique(list) {
  return [...new Set(list.filter(Boolean))];
}

function usableAuthor(name) {
  const value = String(name || '').trim();
  if (!value) return '';
  if (/^(super user|admin|administrator|joomla|unknown|webmaster)$/i.test(value)) return '';
  return value;
}

function looksLikePersonName(value) {
  const parts = String(value || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length < 2 || parts.length > 6) return false;
  return parts.every((part) => /^[\p{L}][\p{L}.'’-]*$/u.test(part));
}

function splitAuthorTitle(rawTitle) {
  const value = String(rawTitle || '').trim();
  const match = value.match(/^([^:]{2,80}):\s+(.+)$/);
  if (!match) return { author: '', title: value };
  const author = match[1].trim();
  if (!looksLikePersonName(author)) return { author: '', title: value };
  return { author, title: match[2].trim() };
}

function cleanPublicationTitle(rawTitle) {
  return String(rawTitle || '')
    .replace(/\s+Nr\.\s*\d{4}\/\d+\.?$/i, '')
    .replace(/\.$/, '')
    .trim();
}

function authorFromCitation(html) {
  const text = stripTags(html);
  const match = text.match(/\b([A-ZÁÉÍÓÖŐÚÜŰ][\p{L}'’-]+),\s+([A-ZÁÉÍÓÖŐÚÜŰ][\p{L}'’-]+)\s*:/u);
  if (!match) return '';
  return usableAuthor(`${match[2]} ${match[1]}`);
}

function pdfVersionScore(url) {
  let name = String(url || '');
  try {
    name = decodeURIComponent(new URL(url).pathname);
  } catch {
    // Keep the raw value when the URL cannot be parsed.
  }
  const lower = name.toLowerCase();
  const version = lower.match(/(?:^|[_\-.])v(\d+)(?:[_\-.]|$)/);
  if (version) return 100 + Number(version[1]);
  if (/updated|revised|final/.test(lower)) return 50;
  return 0;
}

function preferPdfUrl(urls) {
  const list = unique(urls);
  if (!list.length) return '';
  return [...list].sort((left, right) => {
    const score = pdfVersionScore(right) - pdfVersionScore(left);
    if (score) return score;
    return list.indexOf(right) - list.indexOf(left);
  })[0];
}

function pdfWorkKey(url) {
  let name = String(url || '');
  try {
    name = decodeURIComponent(new URL(url).pathname);
  } catch {
    // Keep the raw value when the URL cannot be parsed.
  }
  const file = name.split('/').filter(Boolean).pop() || name;
  return file
    .replace(/\.pdf$/i, '')
    .replace(/(?:^|[_\-.])v\d+(?=[_\-.]|$)/gi, '')
    .replace(/[_-]+/g, '_')
    .toLowerCase();
}

function looksLikeArticlePage(html) {
  const source = String(html || '');
  return (
    /<article\b/i.test(source) ||
    /citation_title/i.test(source) ||
    /property=["']og:type["'][^>]*content=["']article["']/i.test(source) ||
    /<meta\b[^>]*property=["']og:type["'][^>]*content=["']article["']/i.test(source)
  );
}

function safeHttpUrl(value, base) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = base ? new URL(raw, base) : new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function optionalHttpUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return { ok: true, url: '' };
  if (raw.length > 2048) return { ok: false, url: '' };
  const url = safeHttpUrl(raw);
  return url ? { ok: true, url } : { ok: false, url: '' };
}

function clipCitation(value) {
  const text = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  return text.length > 8000 ? text.slice(0, 8000) : text;
}

function canonicalPageUrl(html, pageUrl) {
  const source = String(html || '');
  const linkTags = source.match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    const rel = (tag.match(/\brel\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    if (!/\bcanonical\b/i.test(rel)) continue;
    const href = (tag.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1];
    const resolved = safeHttpUrl(href, pageUrl);
    if (resolved) return resolved;
  }
  return safeHttpUrl(firstMeta(html, ['og:url']), pageUrl) || safeHttpUrl(pageUrl);
}

function publicationSourceUrl(candidate, html, pageUrl, submittedUrl) {
  const landing = safeHttpUrl(candidate && candidate.landingUrl);
  const current = safeHttpUrl(candidate && candidate.sourceUrl);
  const page = safeHttpUrl(pageUrl);
  const submitted = safeHttpUrl(submittedUrl);
  const canonical = html ? canonicalPageUrl(html, page || landing || current) : '';
  if (landing && current && landing !== current) return landing;
  return canonical || landing || page || current || submitted || '';
}

const CITATION_LABEL_RE =
  /^(?:suggested citation|how to cite(?: this(?: article| paper| work| page)?)?|cite this(?: article| paper| work)?|citation|hivatkozás|javasolt hivatkozás|idézés|idézze(?: így)?)\s*:?\s*$/i;

function looksLikeCitationText(value) {
  const text = clipCitation(stripTags(value));
  if (text.length < 20 || text.length > 2000) return false;
  if (/^https?:\/\/\S+$/i.test(text)) return false;
  if (/^download citation\b/i.test(text)) return false;
  if (CITATION_LABEL_RE.test(text)) return false;
  return /[\p{L}]/u.test(text);
}

function extractJsonLdNodes(html) {
  const nodes = [];
  const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(String(html || '')))) {
    try {
      const parsed = JSON.parse(match[1]);
      const stack = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (stack.length) {
        const node = stack.pop();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node)) {
          stack.push(...node);
          continue;
        }
        nodes.push(node);
        if (Array.isArray(node['@graph'])) stack.push(...node['@graph']);
      }
    } catch {
      // Ignore invalid JSON-LD from remote pages.
    }
  }
  return nodes;
}

function jsonLdTypes(node) {
  const raw = node && node['@type'];
  return (Array.isArray(raw) ? raw : [raw]).map((item) => String(item || '').toLowerCase()).filter(Boolean);
}

function jsonLdText(value) {
  if (!value) return '';
  if (typeof value === 'string') return decodeEntities(value);
  if (Array.isArray(value)) return jsonLdText(value[0]);
  if (typeof value === 'object') return jsonLdText(value.name || value.headline || value['@id'] || '');
  return '';
}

function extractExplicitCitation(html) {
  const source = String(html || '');
  const metaCitation = firstMeta(source, [
    'citation_reference',
    'dc.identifier.citation',
    'DC.identifier.citation',
    'dcterms.bibliographicCitation',
    'DC.bibliographicCitation',
    'eprints.citation',
    'bepress_citation_reference',
  ]);
  if (looksLikeCitationText(metaCitation)) return clipCitation(metaCitation);

  for (const node of extractJsonLdNodes(source)) {
    if (typeof node.citation === 'string' && looksLikeCitationText(node.citation)) {
      return clipCitation(node.citation);
    }
  }

  const cite = source.match(/<cite\b[^>]*>([\s\S]*?)<\/cite>/i);
  if (cite && looksLikeCitationText(cite[1])) return clipCitation(stripTags(cite[1]));

  const marked = source.match(
    /<([a-z0-9]+)\b[^>]*(?:id|class)\s*=\s*["'][^"']*\bcitation\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i
  );
  if (marked && looksLikeCitationText(marked[2])) return clipCitation(stripTags(marked[2]));

  const labeledBlock = source.match(
    /<(h[1-6]|p|dt|strong|b|legend)\b[^>]*>\s*(?:<[^>]+>\s*)*(Suggested citation|How to cite(?: this(?: article| paper| work| page)?)?|Cite this(?: article| paper| work)?|Citation|Hivatkozás|Javasolt hivatkozás|Idézés|Idézze(?: így)?)\s*:?\s*(?:<\/[^>]+>\s*)*<\/\1>\s*(?:<(p|div|blockquote|dd|cite|li)\b[^>]*>([\s\S]*?)<\/\3>)/i
  );
  if (labeledBlock && looksLikeCitationText(labeledBlock[4])) {
    return clipCitation(stripTags(labeledBlock[4]));
  }

  const inline = source.match(
    /<(p|div|li|dd)\b[^>]*>\s*(?:<(?:strong|b|span)\b[^>]*>\s*)?(Suggested citation|How to cite(?: this(?: article| paper| work| page)?)?|Cite this(?: article| paper| work)?|Citation|Hivatkozás|Javasolt hivatkozás|Idézés|Idézze(?: így)?)\s*:\s*(?:<\/(?:strong|b|span)>\s*)?([\s\S]*?)<\/\1>/i
  );
  if (inline && looksLikeCitationText(inline[3])) return clipCitation(stripTags(inline[3]));

  return '';
}

function issnFrom(value) {
  const match = String(value || '').match(/\bISSN[:\s]*([0-9]{4}-[0-9]{3}[0-9X])\b/i);
  return match ? match[1].toUpperCase() : '';
}

function seriesNumberFrom(value) {
  const match = String(value || '').match(/\b(?:Nr\.|No\.|Nº)\s*(\d{4}\/\d+)\b/i);
  return match ? match[1] : '';
}

function bibliographicExtras(html, candidate, pageUrl) {
  const source = String(html || '');
  const extras = {
    container:
      firstMeta(source, [
        'citation_journal_title',
        'citation_conference_title',
        'citation_technical_report_institution',
        'citation_dissertation_institution',
        'dc.source',
        'DC.source',
      ]) ||
      (candidate && candidate.container) ||
      '',
    volume: firstMeta(source, ['citation_volume']) || (candidate && candidate.volume) || '',
    issue: firstMeta(source, ['citation_issue']) || (candidate && candidate.issue) || '',
    pages:
      [firstMeta(source, ['citation_firstpage']), firstMeta(source, ['citation_lastpage'])].filter(Boolean).join('–') ||
      (candidate && candidate.pages) ||
      '',
    publisher: firstMeta(source, ['citation_publisher', 'dc.publisher', 'DC.publisher']) || (candidate && candidate.publisher) || '',
    issn: issnFrom(firstMeta(source, ['citation_issn', 'citation_isbn'])) || (candidate && candidate.issn) || issnFrom(source),
    seriesNumber: (candidate && candidate.seriesNumber) || seriesNumberFrom(`${candidate && candidate.title} ${source} ${pageUrl || ''}`),
  };

  for (const node of extractJsonLdNodes(source)) {
    const types = jsonLdTypes(node);
    if (types.some((type) => ['scholarlyarticle', 'article', 'creativework', 'report', 'thesis'].includes(type))) {
      extras.container = extras.container || jsonLdText(node.isPartOf) || jsonLdText(node.periodical);
      extras.publisher = extras.publisher || jsonLdText(node.publisher);
      extras.issn = extras.issn || issnFrom(jsonLdText(node.issn) || '');
      extras.volume = extras.volume || jsonLdText(node.volumeNumber);
      extras.issue = extras.issue || jsonLdText(node.issueNumber);
    }
    if (types.includes('website') || types.includes('organization') || types.includes('periodical')) {
      const name = jsonLdText(node.name);
      if (name && /working papers|journal|review|studies|periodical|folyóirat/i.test(name)) {
        extras.container = extras.container || name;
      }
    }
  }

  if (!extras.container) {
    const series = stripTags(source).match(
      /\b((?:[\p{L}][\p{L}.'’-]*\s+){0,6}(?:Working Papers|Law Working Papers))\b/u
    );
    if (series) extras.container = series[1].trim();
  }
  return extras;
}

function reconstructCitation(candidate, extras = {}) {
  const authors = ((candidate && candidate.authors) || []).map((name) => String(name || '').trim()).filter(Boolean);
  const title = String((candidate && candidate.title) || '').trim();
  const year = String((candidate && candidate.year) || '').trim();
  const doi = extractDoi((candidate && candidate.doi) || '');
  const container = String(extras.container || (candidate && candidate.container) || '').trim();
  const volume = String(extras.volume || (candidate && candidate.volume) || '').trim();
  const issue = String(extras.issue || (candidate && candidate.issue) || '').trim();
  const pages = String(extras.pages || (candidate && candidate.pages) || '').trim();
  const publisher = String(extras.publisher || (candidate && candidate.publisher) || '').trim();
  const issn = String(extras.issn || (candidate && candidate.issn) || '').trim();
  const seriesNumber = String(extras.seriesNumber || (candidate && candidate.seriesNumber) || '').trim();
  const url = safeHttpUrl((candidate && (candidate.sourceUrl || candidate.landingUrl)) || '');

  if (!title || !authors.length) return '';
  const hasVenue = Boolean(container || doi || seriesNumber || issn || publisher || volume || issue);
  if (!hasVenue) return '';

  const parts = [`${authors.join(', ')}: ${title}`];
  if (container) {
    let venue = container;
    if (seriesNumber) venue += ` ${seriesNumber}`;
    else if (volume && issue) venue += ` ${volume}(${issue})`;
    else if (volume) venue += ` ${volume}`;
    else if (issue) venue += ` ${issue}`;
    if (pages) venue += `, ${pages}`;
    parts.push(venue);
  } else if (seriesNumber) {
    parts.push(seriesNumber);
  }
  if (publisher && year) parts.push(`${publisher}, ${year}`);
  else if (year) parts.push(year);
  if (issn) parts.push(`ISSN ${issn}`);
  if (doi) parts.push(`https://doi.org/${doi}`);
  else if (url) parts.push(url);
  return clipCitation(`${parts.join('. ')}.`.replace(/\.\.+/g, '.'));
}

function resolveSourceCitation(html, candidate, pageUrl) {
  const explicit = html ? extractExplicitCitation(html) : '';
  if (explicit) return explicit;
  if (candidate && candidate.sourceCitation && looksLikeCitationText(candidate.sourceCitation)) {
    return clipCitation(candidate.sourceCitation);
  }
  return reconstructCitation(candidate, html ? bibliographicExtras(html, candidate, pageUrl) : candidate || {});
}

function attachSourceFields(candidate, html, pageUrl, submittedUrl) {
  const next = { ...(candidate || emptyCandidate(pageUrl || submittedUrl || '')) };
  if (next.preserveSourceUrl) {
    const submitted = safeHttpUrl(submittedUrl) || safeHttpUrl(next.sourceUrl) || next.sourceUrl || '';
    if (submitted) {
      next.sourceUrl = submitted;
      if (!safeHttpUrl(next.landingUrl) || next.landingUrl !== submitted) next.landingUrl = submitted;
    }
  } else {
    next.sourceUrl = publicationSourceUrl(next, html, pageUrl, submittedUrl);
    if (next.sourceUrl && !safeHttpUrl(next.landingUrl)) next.landingUrl = next.sourceUrl;
  }
  next.sourceCitation = resolveSourceCitation(html, next, pageUrl) || '';
  return next;
}

function emptyCandidate(sourceUrl) {
  const safe = safeHttpUrl(sourceUrl) || sourceUrl || '';
  return {
    title: '',
    authors: [],
    abstract: '',
    year: '',
    doi: '',
    keywords: '',
    pdfUrl: '',
    landingUrl: safe,
    sourceUrl: safe,
    sourceCitation: '',
    container: '',
    volume: '',
    issue: '',
    pages: '',
    publisher: '',
    issn: '',
    seriesNumber: '',
  };
}

function parseHtmlPublication(html, pageUrl) {
  const candidate = emptyCandidate(pageUrl);
  const rawTitle =
    firstMeta(html, ['citation_title', 'dc.title', 'DC.title', 'og:title', 'twitter:title']) ||
    stripTags((String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const split = splitAuthorTitle(rawTitle);
  candidate.title = cleanPublicationTitle(split.title || rawTitle);
  candidate.authors = unique(
    [
      ...metaValues(html, ['citation_author', 'dc.creator', 'DC.creator', 'author']),
      split.author,
      authorFromCitation(html),
    ]
      .map(usableAuthor)
      .filter(Boolean)
  );
  candidate.abstract = firstMeta(html, [
    'citation_abstract',
    'dc.description',
    'DC.description',
    'og:description',
    'description',
  ]);
  candidate.year = yearFrom(
    firstMeta(html, [
      'citation_publication_date',
      'citation_date',
      'dc.date',
      'DC.date',
      'article:published_time',
      'datePublished',
    ]) ||
      rawTitle ||
      pageUrl
  );
  candidate.doi = extractDoi(
    firstMeta(html, ['citation_doi', 'dc.identifier', 'DC.identifier', 'bepress_citation_doi']) || html
  );
  candidate.keywords = unique(metaValues(html, ['citation_keywords', 'dc.subject', 'keywords'])).join(', ');
  const pdfMeta = firstMeta(html, ['citation_pdf_url', 'wkhealth_pdf_url']);
  candidate.pdfUrl = pdfMeta || preferPdfUrl(findPdfLinks(html, pageUrl));
  candidate.landingUrl = safeHttpUrl(pageUrl) || pageUrl;
  const extras = bibliographicExtras(html, candidate, pageUrl);
  candidate.container = extras.container;
  candidate.volume = extras.volume;
  candidate.issue = extras.issue;
  candidate.pages = extras.pages;
  candidate.publisher = extras.publisher;
  candidate.issn = extras.issn;
  candidate.seriesNumber = extras.seriesNumber;
  return attachSourceFields(candidate, html, pageUrl, pageUrl);
}

function findPdfLinks(html, pageUrl) {
  const hrefs = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let match;
  while ((match = re.exec(String(html)))) {
    hrefs.push(match[1]);
  }
  const pdfs = [];
  for (const href of hrefs) {
    try {
      const absolute = new URL(href, pageUrl).toString();
      if (/\.pdf($|[?#])/i.test(absolute) || /\/pdf(\/|$)/i.test(absolute)) {
        pdfs.push(absolute);
      }
    } catch {
      // Ignore invalid hrefs from remote pages.
    }
  }
  return unique(pdfs);
}

function findCandidateLinks(html, pageUrl) {
  const hrefs = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(String(html)))) {
    hrefs.push({ href: match[1], text: stripTags(match[2]) });
  }
  const candidates = [];
  for (const item of hrefs) {
    let absolute;
    try {
      absolute = new URL(item.href, pageUrl).toString();
    } catch {
      continue;
    }
    const doi = extractDoi(absolute) || extractDoi(item.text);
    const looksLikePaper =
      Boolean(doi) ||
      /\.pdf($|[?#])/i.test(absolute) ||
      /arxiv\.org\/(abs|pdf)\//i.test(absolute) ||
      /ssrn\.com\/abstract=/i.test(absolute) ||
      /papers\.ssrn\.com\/sol3\/papers\.cfm\?[^#]*abstract_?id=/i.test(absolute) ||
      /zenodo\.org\/record(s)?\//i.test(absolute) ||
      /doi\.org\//i.test(absolute);
    if (!looksLikePaper) continue;
    candidates.push(
      attachSourceFields(
        {
          title: item.text || doi || absolute,
          authors: [],
          abstract: '',
          year: yearFrom(item.text),
          doi,
          keywords: '',
          pdfUrl: /\.pdf($|[?#])/i.test(absolute) ? absolute : '',
          landingUrl: safeHttpUrl(absolute) || absolute,
          sourceUrl: safeHttpUrl(absolute) || absolute,
        },
        '',
        absolute,
        pageUrl
      )
    );
  }
  const seen = new Set();
  return candidates.filter((item) => {
    const key = item.doi || item.landingUrl;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function looksLikePdf(buffer, contentType) {
  if (buffer && buffer.length >= 5 && buffer.slice(0, 5).toString() === '%PDF-') return true;
  return /application\/pdf/i.test(contentType || '');
}

function isOrcidUrl(url) {
  return /orcid\.org\//i.test(url) || ORCID_RE.test(url);
}

function isMtmtUrl(url) {
  return /mtmt\.hu/i.test(url);
}

function isProfileLike(url, html) {
  if (isOrcidUrl(url) || isMtmtUrl(url)) return true;
  const pdfWorks = unique(findPdfLinks(html, url).map(pdfWorkKey)).length;
  const doiCount = unique(String(html).match(/doi\.org\/10\.[^\s"'<>]+/gi) || []).length;
  if (looksLikeArticlePage(html) && pdfWorks <= 1 && doiCount <= 1) return false;
  return pdfWorks + doiCount >= 2;
}

async function fetchJson(fetcher, url, headers = {}) {
  const response = await fetcher.fetchUrl(url, {
    headers: { accept: 'application/json', 'user-agent': SCHOLARLY_USER_AGENT, ...headers },
  });
  if (response.status >= 400) {
    throw new SafeFetchError('fetch_failed', `Remote server returned ${response.status}`);
  }
  return JSON.parse(response.buffer.toString('utf8'));
}

function candidateFromCrossref(message, sourceUrl) {
  const candidate = emptyCandidate(sourceUrl);
  candidate.title = Array.isArray(message.title) ? message.title[0] : message.title || '';
  candidate.authors = (message.author || []).map((author) =>
    [author.given, author.family].filter(Boolean).join(' ')
  );
  candidate.abstract = stripScholarlyAbstract(message.abstract || '');
  const parts =
    (message.published && message.published['date-parts'] && message.published['date-parts'][0]) ||
    (message.issued && message.issued['date-parts'] && message.issued['date-parts'][0]) ||
    (message.posted && message.posted['date-parts'] && message.posted['date-parts'][0]) ||
    [];
  candidate.year = parts[0] ? String(parts[0]) : '';
  candidate.doi = message.DOI || '';
  candidate.keywords = (message.subject || []).join(', ');
  candidate.landingUrl = safeHttpUrl(message.URL) || safeHttpUrl(sourceUrl) || sourceUrl;
  candidate.container = scholarlyContainer(
    candidate.doi,
    Array.isArray(message['container-title']) ? message['container-title'][0] || '' : message['container-title'] || ''
  );
  candidate.volume = message.volume || '';
  candidate.issue = message.issue || '';
  candidate.pages = message.page || '';
  candidate.publisher = message.publisher || '';
  candidate.issn = Array.isArray(message.ISSN) ? message.ISSN[0] || '' : message.ISSN || '';
  const pdfLink = (message.link || []).find((link) => /pdf/i.test(link['content-type'] || '') || /\.pdf$/i.test(link.URL || ''));
  candidate.pdfUrl = pdfLink ? pdfLink.URL : '';
  if (typeof message.citation === 'string') candidate.sourceCitation = clipCitation(message.citation);
  return attachSourceFields(candidate, '', candidate.landingUrl, sourceUrl);
}

function candidateFromOpenAlex(work, sourceUrl) {
  const candidate = emptyCandidate(sourceUrl);
  candidate.title = work.title || work.display_name || '';
  candidate.authors = (work.authorships || []).map((item) => item.author && item.author.display_name).filter(Boolean);
  candidate.abstract = invertedAbstract(work.abstract_inverted_index);
  candidate.year = work.publication_year ? String(work.publication_year) : '';
  candidate.doi = extractDoi(work.doi || '');
  candidate.keywords = (work.keywords || []).map((item) => item.display_name || item.keyword).filter(Boolean).join(', ');
  candidate.landingUrl =
    safeHttpUrl(work.primary_location && work.primary_location.landing_page_url) || safeHttpUrl(sourceUrl) || sourceUrl;
  candidate.pdfUrl = openAccessPdfUrl(work);
  const locationSource =
    (work.best_oa_location && work.best_oa_location.source) ||
    (work.primary_location && work.primary_location.source);
  candidate.container = scholarlyContainer(
    candidate.doi,
    (locationSource && (locationSource.display_name || locationSource.host_organization_name)) || ''
  );
  candidate.volume = (work.biblio && work.biblio.volume) || '';
  candidate.issue = (work.biblio && work.biblio.issue) || '';
  candidate.pages = [work.biblio && work.biblio.first_page, work.biblio && work.biblio.last_page].filter(Boolean).join('–');
  candidate.publisher = (locationSource && locationSource.host_organization_name) || '';
  candidate.issn = (locationSource && Array.isArray(locationSource.issn) && locationSource.issn[0]) || '';
  return attachSourceFields(candidate, '', candidate.landingUrl, sourceUrl);
}

function invertedAbstract(index) {
  if (!index || typeof index !== 'object') return '';
  const pairs = [];
  for (const [word, positions] of Object.entries(index)) {
    for (const position of positions) pairs.push([position, word]);
  }
  return pairs
    .sort((a, b) => a[0] - b[0])
    .map((item) => item[1])
    .join(' ');
}

function mergeScholarlyCandidates(primary, secondary) {
  if (!primary) return secondary;
  if (!secondary) return primary;
  return {
    ...primary,
    authors: primary.authors && primary.authors.length ? primary.authors : secondary.authors,
    title: primary.title || secondary.title,
    abstract: primary.abstract || secondary.abstract,
    year: primary.year || secondary.year,
    keywords: primary.keywords || secondary.keywords,
    pdfUrl: primary.pdfUrl || secondary.pdfUrl,
    doi: primary.doi || secondary.doi,
    container: primary.container || secondary.container,
    volume: primary.volume || secondary.volume,
    issue: primary.issue || secondary.issue,
    pages: primary.pages || secondary.pages,
    publisher: primary.publisher || secondary.publisher,
    issn: primary.issn || secondary.issn,
    sourceCitation: primary.sourceCitation || secondary.sourceCitation,
  };
}

async function resolveDoi(fetcher, doi, sourceUrl) {
  let candidate = null;
  try {
    const crossref = await fetchJson(fetcher, `https://api.crossref.org/works/${encodeURIComponent(doi)}`);
    if (crossref && crossref.message) candidate = candidateFromCrossref(crossref.message, sourceUrl);
  } catch {
    // Fall through to OpenAlex.
  }
  try {
    const work = await fetchJson(fetcher, `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`);
    if (work && (work.title || work.display_name)) {
      candidate = mergeScholarlyCandidates(candidate, candidateFromOpenAlex(work, sourceUrl));
    }
  } catch {
    // Keep Crossref metadata when OpenAlex is unavailable.
  }
  return candidate;
}

function applySubmittedSource(candidate, sourceUrl, flags = {}) {
  const next = { ...(candidate || emptyCandidate(sourceUrl)) };
  const submitted = safeHttpUrl(sourceUrl) || sourceUrl || '';
  if (flags.preserveSourceUrl && submitted) {
    next.preserveSourceUrl = true;
    next.sourceUrl = submitted;
    next.landingUrl = submitted;
  }
  if (flags.blockedSource) next.blockedSource = true;
  next.metadataOnly = Boolean(flags.blockedSource || next.blockedSource || !next.pdfUrl);
  return next;
}

async function discoverFromScholarlyDoi(fetcher, doi, sourceUrl, flags = {}) {
  const resolved = await resolveDoi(fetcher, doi, sourceUrl);
  if (!resolved || !resolved.title) return null;
  resolved.doi = resolved.doi || doi;
  const prepared = applySubmittedSource(resolved, sourceUrl, flags);
  const enriched = await enrichCandidate(fetcher, prepared);
  const candidate = applySubmittedSource(enriched, sourceUrl, flags);
  if (!candidate.sourceCitation) {
    candidate.sourceCitation = reconstructCitation(candidate, candidate);
  }
  return {
    kind: 'single',
    sourceUrl: safeHttpUrl(sourceUrl) || sourceUrl,
    candidates: [candidate],
  };
}

async function downloadPdfIfPublic(fetcher, pdfUrl) {
  if (!pdfUrl) return null;
  try {
    const response = await fetcher.fetchUrl(pdfUrl, { maxBytes: fetcher.maxPdfBytes });
    if (response.status >= 400) return null;
    if (!looksLikePdf(response.buffer, response.contentType)) return null;
    return {
      buffer: response.buffer,
      filename: filenameFromUrl(response.finalUrl || pdfUrl),
    };
  } catch {
    return null;
  }
}

function filenameFromUrl(url) {
  try {
    const parsed = new URL(url);
    const last = parsed.pathname.split('/').filter(Boolean).pop() || 'paper.pdf';
    return last.toLowerCase().endsWith('.pdf') ? last : `${last}.pdf`;
  } catch {
    return 'paper.pdf';
  }
}

async function discoverOrcid(fetcher, url) {
  const orcid = extractOrcid(url);
  if (!orcid) return [];
  const data = await fetchJson(fetcher, `https://pub.orcid.org/v3.0/${orcid}/works`, {
    accept: 'application/json',
  });
  const groups = data.group || [];
  const candidates = [];
  for (const group of groups) {
    const summary = (group['work-summary'] || [])[0];
    if (!summary) continue;
    const candidate = emptyCandidate(url);
    candidate.title = (summary.title && summary.title.title && summary.title.title.value) || '';
    const year = summary['publication-date'] && summary['publication-date'].year && summary['publication-date'].year.value;
    candidate.year = year ? String(year) : '';
    const ids = (summary['external-ids'] && summary['external-ids']['external-id']) || [];
    const doiId = ids.find((item) => String(item['external-id-type'] || '').toLowerCase() === 'doi');
    candidate.doi = doiId ? extractDoi(doiId['external-id-value']) : '';
    candidate.landingUrl =
      safeHttpUrl(summary.url && summary.url.value) ||
      (candidate.doi ? `https://doi.org/${candidate.doi}` : safeHttpUrl(url) || url);
    candidates.push(attachSourceFields(candidate, '', candidate.landingUrl, url));
  }
  return candidates.filter((item) => item.title);
}

function normalizeInputUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) throw new SafeFetchError('invalid_url', 'A URL is required');
  if (DOI_RE.test(value) && !/^https?:/i.test(value)) {
    return `https://doi.org/${extractDoi(value)}`;
  }
  if (ORCID_RE.test(value) && !/^https?:/i.test(value)) {
    return `https://orcid.org/${extractOrcid(value)}`;
  }
  if (!/^https?:\/\//i.test(value)) {
    return `https://${value}`;
  }
  return value;
}

function citationFileUrls(html, pageUrl) {
  const urls = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(String(html || '')))) {
    const href = match[1];
    const text = stripTags(match[2]);
    const absolute = safeHttpUrl(href, pageUrl);
    if (!absolute) continue;
    if (/\.txt($|[?#])/i.test(absolute) && (/citation/i.test(absolute) || /txt|citation|hivatkoz/i.test(text))) {
      urls.push(absolute);
    }
  }
  return unique(urls);
}

async function citationFromLinkedFiles(fetcher, html, pageUrl) {
  for (const url of citationFileUrls(html, pageUrl)) {
    try {
      const response = await fetcher.fetchUrl(url, { maxBytes: 64 * 1024 });
      if (response.status >= 400) continue;
      const text = response.buffer.toString('utf8');
      const first = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => looksLikeCitationText(line));
      if (first) return clipCitation(first);
    } catch {
      // Keep looking if a citation file cannot be read.
    }
  }
  return '';
}

async function enrichCandidate(fetcher, candidate) {
  let next = { ...candidate };
  let landingHtml = '';
  let landingUrl = next.landingUrl || next.sourceUrl || '';
  if (next.doi) {
    const resolved = await resolveDoi(fetcher, next.doi, next.landingUrl || next.sourceUrl);
    if (resolved) {
      next = {
        ...resolved,
        ...Object.fromEntries(Object.entries(next).filter(([, value]) => (Array.isArray(value) ? value.length : value))),
        authors: next.authors && next.authors.length ? next.authors : resolved.authors,
        title: next.title || resolved.title,
        abstract: next.abstract || resolved.abstract,
        year: next.year || resolved.year,
        keywords: next.keywords || resolved.keywords,
        pdfUrl: next.pdfUrl || resolved.pdfUrl,
        doi: next.doi || resolved.doi,
        container: next.container || resolved.container,
        volume: next.volume || resolved.volume,
        issue: next.issue || resolved.issue,
        pages: next.pages || resolved.pages,
        publisher: next.publisher || resolved.publisher,
        issn: next.issn || resolved.issn,
        sourceCitation: next.sourceCitation || resolved.sourceCitation,
        preserveSourceUrl: next.preserveSourceUrl || resolved.preserveSourceUrl,
        blockedSource: next.blockedSource || resolved.blockedSource,
      };
    }
  }
  const shouldReadLanding =
    next.landingUrl &&
    !next.preserveSourceUrl &&
    !/\.pdf($|[?#])/i.test(next.landingUrl) &&
    (!next.title || !(next.authors && next.authors.length) || !next.sourceCitation);
  if (shouldReadLanding) {
    try {
      const page = await fetcher.fetchUrl(next.landingUrl);
      if (page.status < 400 && !looksLikePdf(page.buffer, page.contentType)) {
        landingHtml = page.buffer.toString('utf8');
        landingUrl = page.finalUrl || next.landingUrl;
        const parsed = parseHtmlPublication(landingHtml, landingUrl);
        next = {
          ...parsed,
          ...Object.fromEntries(Object.entries(next).filter(([, value]) => (Array.isArray(value) ? value.length : value))),
          authors: next.authors && next.authors.length ? next.authors : parsed.authors,
          title: next.title && next.title !== next.landingUrl ? next.title : parsed.title || next.title,
          sourceCitation: parsed.sourceCitation || next.sourceCitation,
          container: next.container || parsed.container,
          volume: next.volume || parsed.volume,
          issue: next.issue || parsed.issue,
          pages: next.pages || parsed.pages,
          publisher: next.publisher || parsed.publisher,
          issn: next.issn || parsed.issn,
          seriesNumber: next.seriesNumber || parsed.seriesNumber,
        };
      }
    } catch {
      // Keep the candidate even if the landing page cannot be read.
    }
  }
  if (!next.sourceCitation && landingHtml) {
    next.sourceCitation = await citationFromLinkedFiles(fetcher, landingHtml, landingUrl);
  }
  const attached = attachSourceFields(next, landingHtml, landingUrl, next.sourceUrl || next.landingUrl);
  attached.metadataOnly = Boolean(attached.blockedSource || !attached.pdfUrl);
  return attached;
}

async function discoverPublications(rawUrl, fetcher) {
  const sourceUrl = normalizeInputUrl(rawUrl);
  const ssrnId = extractSsrnId(sourceUrl);
  const doi = extractDoi(sourceUrl) || ssrnDoiFromId(ssrnId);
  const arxivId = extractArxivId(sourceUrl);

  if (isOrcidUrl(sourceUrl)) {
    const discovered = await discoverOrcid(fetcher, sourceUrl);
    const candidates = [];
    for (const candidate of discovered) {
      candidates.push(await enrichCandidate(fetcher, candidate));
    }
    return { kind: 'multi', sourceUrl: safeHttpUrl(sourceUrl) || sourceUrl, candidates };
  }

  if (ssrnId) {
    const discovered = await discoverFromScholarlyDoi(fetcher, doi, sourceUrl, {
      preserveSourceUrl: true,
      blockedSource: true,
    });
    if (discovered) return discovered;
    throw new SafeFetchError('fetch_failed', 'The SSRN paper metadata could not be read');
  }

  if (doi && (/doi\.org\//i.test(sourceUrl) || sourceUrl === `https://doi.org/${doi}`)) {
    const discovered = await discoverFromScholarlyDoi(fetcher, doi, sourceUrl);
    if (discovered) return discovered;
    const resolved = emptyCandidate(sourceUrl);
    resolved.doi = doi;
    resolved.landingUrl = sourceUrl;
    const enriched = await enrichCandidate(fetcher, resolved);
    return { kind: 'single', sourceUrl: safeHttpUrl(sourceUrl) || sourceUrl, candidates: [enriched] };
  }

  let response;
  try {
    response = await fetcher.fetchUrl(sourceUrl, { maxBytes: fetcher.maxPdfBytes });
  } catch (err) {
    if (doi) {
      const discovered = await discoverFromScholarlyDoi(fetcher, doi, sourceUrl, {
        preserveSourceUrl: true,
        blockedSource: true,
      });
      if (discovered) return discovered;
    }
    throw err;
  }
  if (response.status >= 400 || looksLikeChallengeResponse(response)) {
    const pageText = response.buffer ? response.buffer.toString('utf8') : '';
    const blockedDoi = doi || extractDoi(pageText) || ssrnDoiFromId(extractSsrnId(pageText));
    if (blockedDoi) {
      const discovered = await discoverFromScholarlyDoi(fetcher, blockedDoi, sourceUrl, {
        preserveSourceUrl: true,
        blockedSource: true,
      });
      if (discovered) return discovered;
    }
    throw new SafeFetchError('fetch_failed', `Remote server returned ${response.status}`);
  }

  if (looksLikePdf(response.buffer, response.contentType)) {
    const candidate = emptyCandidate(response.finalUrl);
    candidate.title = filenameFromUrl(response.finalUrl).replace(/\.pdf$/i, '');
    candidate.pdfUrl = safeHttpUrl(response.finalUrl) || response.finalUrl;
    candidate.doi = doi;
    if (arxivId) {
      candidate.landingUrl = `https://arxiv.org/abs/${arxivId}`;
    }
    const finalized = attachSourceFields(candidate, '', candidate.landingUrl || response.finalUrl, sourceUrl);
    return {
      kind: 'single',
      sourceUrl: safeHttpUrl(response.finalUrl) || sourceUrl,
      candidates: [finalized],
      pdf: { buffer: response.buffer, filename: filenameFromUrl(response.finalUrl) },
    };
  }

  const html = response.buffer.toString('utf8');
  if (isProfileLike(response.finalUrl, html) || isMtmtUrl(response.finalUrl)) {
    let candidates = findCandidateLinks(html, response.finalUrl);
    if (!candidates.length) {
      const parsed = parseHtmlPublication(html, response.finalUrl);
      if (parsed.title) candidates = [parsed];
    }
    const enriched = [];
    for (const candidate of candidates) {
      enriched.push(await enrichCandidate(fetcher, candidate));
    }
    return {
      kind: enriched.length > 1 ? 'multi' : 'single',
      sourceUrl: safeHttpUrl(response.finalUrl) || sourceUrl,
      candidates: enriched,
    };
  }

  let candidate = parseHtmlPublication(html, response.finalUrl);
  if (doi) candidate.doi = candidate.doi || doi;
  if (arxivId && !candidate.pdfUrl) candidate.pdfUrl = `https://arxiv.org/pdf/${arxivId}.pdf`;
  if (!candidate.sourceCitation) {
    candidate.sourceCitation = await citationFromLinkedFiles(fetcher, html, response.finalUrl);
  }
  candidate = attachSourceFields(candidate, html, response.finalUrl, sourceUrl);
  if (candidate.doi) {
    candidate = await enrichCandidate(fetcher, candidate);
  }
  return {
    kind: 'single',
    sourceUrl: candidate.sourceUrl || safeHttpUrl(response.finalUrl) || sourceUrl,
    candidates: [candidate],
  };
}

async function materializeCandidate(fetcher, candidate) {
  const enriched = await enrichCandidate(fetcher, candidate);
  const pdf = await downloadPdfIfPublic(fetcher, enriched.pdfUrl);
  return { candidate: enriched, pdf };
}

module.exports = {
  discoverPublications,
  materializeCandidate,
  parseHtmlPublication,
  findCandidateLinks,
  findPdfLinks,
  preferPdfUrl,
  extractDoi,
  extractSsrnId,
  extractOrcid,
  normalizeInputUrl,
  downloadPdfIfPublic,
  safeHttpUrl,
  optionalHttpUrl,
  extractExplicitCitation,
  reconstructCitation,
  attachSourceFields,
  stripScholarlyAbstract,
  looksLikeChallengeResponse,
};
