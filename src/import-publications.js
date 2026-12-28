'use strict';

const { SafeFetchError } = require('./safe-fetch');

const DOI_RE = /\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i;
const ORCID_RE = /\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/i;
const ARXIV_RE = /arxiv\.org\/(?:abs|pdf|html)\/([0-9]+\.[0-9]+)(v\d+)?/i;
const ARXIV_OLD_RE = /arxiv\.org\/(?:abs|pdf)\/([a-z\-]+\/\d{7})/i;

function decodeEntities(value) {
  return String(value || '')
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&nbsp;', ' ')
    .trim();
}

function stripTags(value) {
  return decodeEntities(String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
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

function emptyCandidate(sourceUrl) {
  return {
    title: '',
    authors: [],
    abstract: '',
    year: '',
    doi: '',
    keywords: '',
    pdfUrl: '',
    landingUrl: sourceUrl || '',
    sourceUrl: sourceUrl || '',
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
  candidate.landingUrl = pageUrl;
  return candidate;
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
      /zenodo\.org\/record(s)?\//i.test(absolute) ||
      /doi\.org\//i.test(absolute);
    if (!looksLikePaper) continue;
    candidates.push({
      title: item.text || doi || absolute,
      authors: [],
      abstract: '',
      year: yearFrom(item.text),
      doi,
      keywords: '',
      pdfUrl: /\.pdf($|[?#])/i.test(absolute) ? absolute : '',
      landingUrl: absolute,
      sourceUrl: pageUrl,
    });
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
    headers: { accept: 'application/json', ...headers },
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
  candidate.abstract = stripTags(message.abstract || '');
  const parts =
    (message.published && message.published['date-parts'] && message.published['date-parts'][0]) ||
    (message.issued && message.issued['date-parts'] && message.issued['date-parts'][0]) ||
    [];
  candidate.year = parts[0] ? String(parts[0]) : '';
  candidate.doi = message.DOI || '';
  candidate.keywords = (message.subject || []).join(', ');
  candidate.landingUrl = message.URL || sourceUrl;
  const pdfLink = (message.link || []).find((link) => /pdf/i.test(link['content-type'] || '') || /\.pdf$/i.test(link.URL || ''));
  candidate.pdfUrl = pdfLink ? pdfLink.URL : '';
  return candidate;
}

function candidateFromOpenAlex(work, sourceUrl) {
  const candidate = emptyCandidate(sourceUrl);
  candidate.title = work.title || work.display_name || '';
  candidate.authors = (work.authorships || []).map((item) => item.author && item.author.display_name).filter(Boolean);
  candidate.abstract = invertedAbstract(work.abstract_inverted_index);
  candidate.year = work.publication_year ? String(work.publication_year) : '';
  candidate.doi = extractDoi(work.doi || '');
  candidate.keywords = (work.keywords || []).map((item) => item.display_name || item.keyword).filter(Boolean).join(', ');
  candidate.landingUrl = (work.primary_location && work.primary_location.landing_page_url) || sourceUrl;
  candidate.pdfUrl =
    (work.primary_location && work.primary_location.pdf_url) ||
    (work.open_access && work.open_access.oa_url) ||
    '';
  return candidate;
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

async function resolveDoi(fetcher, doi, sourceUrl) {
  try {
    const crossref = await fetchJson(fetcher, `https://api.crossref.org/works/${encodeURIComponent(doi)}`);
    if (crossref && crossref.message) return candidateFromCrossref(crossref.message, sourceUrl);
  } catch {
    // Fall through to OpenAlex.
  }
  try {
    const work = await fetchJson(fetcher, `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`);
    if (work && (work.title || work.display_name)) return candidateFromOpenAlex(work, sourceUrl);
  } catch {
    // Fall through to doi.org landing page.
  }
  return null;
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
      (summary.url && summary.url.value) ||
      (candidate.doi ? `https://doi.org/${candidate.doi}` : url);
    candidates.push(candidate);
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

async function enrichCandidate(fetcher, candidate) {
  let next = { ...candidate };
  if (next.doi) {
    const resolved = await resolveDoi(fetcher, next.doi, next.landingUrl || next.sourceUrl);
    if (resolved) {
      next = {
        ...resolved,
        ...Object.fromEntries(Object.entries(next).filter(([, value]) => (Array.isArray(value) ? value.length : value))),
        authors: next.authors.length ? next.authors : resolved.authors,
        title: next.title || resolved.title,
        abstract: next.abstract || resolved.abstract,
        year: next.year || resolved.year,
        keywords: next.keywords || resolved.keywords,
        pdfUrl: next.pdfUrl || resolved.pdfUrl,
        doi: next.doi || resolved.doi,
      };
    }
  }
  if ((!next.title || !next.authors.length) && next.landingUrl && !/\.pdf($|[?#])/i.test(next.landingUrl)) {
    try {
      const page = await fetcher.fetchUrl(next.landingUrl);
      if (page.status < 400 && !looksLikePdf(page.buffer, page.contentType)) {
        const parsed = parseHtmlPublication(page.buffer.toString('utf8'), page.finalUrl);
        next = {
          ...parsed,
          ...Object.fromEntries(Object.entries(next).filter(([, value]) => (Array.isArray(value) ? value.length : value))),
          authors: next.authors.length ? next.authors : parsed.authors,
          title: next.title && next.title !== next.landingUrl ? next.title : parsed.title || next.title,
        };
      }
    } catch {
      // Keep the candidate even if the landing page cannot be read.
    }
  }
  return next;
}

async function discoverPublications(rawUrl, fetcher) {
  const sourceUrl = normalizeInputUrl(rawUrl);
  const doi = extractDoi(sourceUrl);
  const arxivId = extractArxivId(sourceUrl);

  if (isOrcidUrl(sourceUrl)) {
    const candidates = await discoverOrcid(fetcher, sourceUrl);
    return { kind: 'multi', sourceUrl, candidates };
  }

  if (doi && (/doi\.org\//i.test(sourceUrl) || sourceUrl === `https://doi.org/${doi}`)) {
    const resolved = (await resolveDoi(fetcher, doi, sourceUrl)) || emptyCandidate(sourceUrl);
    resolved.doi = resolved.doi || doi;
    resolved.landingUrl = resolved.landingUrl || sourceUrl;
    return { kind: 'single', sourceUrl, candidates: [resolved] };
  }

  const response = await fetcher.fetchUrl(sourceUrl, { maxBytes: fetcher.maxPdfBytes });
  if (response.status >= 400) {
    throw new SafeFetchError('fetch_failed', `Remote server returned ${response.status}`);
  }

  if (looksLikePdf(response.buffer, response.contentType)) {
    const candidate = emptyCandidate(response.finalUrl);
    candidate.title = filenameFromUrl(response.finalUrl).replace(/\.pdf$/i, '');
    candidate.pdfUrl = response.finalUrl;
    candidate.doi = doi;
    if (arxivId) {
      candidate.landingUrl = `https://arxiv.org/abs/${arxivId}`;
    }
    return { kind: 'single', sourceUrl, candidates: [candidate], pdf: { buffer: response.buffer, filename: filenameFromUrl(response.finalUrl) } };
  }

  const html = response.buffer.toString('utf8');
  if (isProfileLike(response.finalUrl, html) || isMtmtUrl(response.finalUrl)) {
    let candidates = findCandidateLinks(html, response.finalUrl);
    if (!candidates.length) {
      const parsed = parseHtmlPublication(html, response.finalUrl);
      if (parsed.title) candidates = [parsed];
    }
    return { kind: candidates.length > 1 ? 'multi' : 'single', sourceUrl: response.finalUrl, candidates };
  }

  let candidate = parseHtmlPublication(html, response.finalUrl);
  if (doi) candidate.doi = candidate.doi || doi;
  if (arxivId && !candidate.pdfUrl) candidate.pdfUrl = `https://arxiv.org/pdf/${arxivId}.pdf`;
  if (candidate.doi) {
    candidate = await enrichCandidate(fetcher, candidate);
  }
  return { kind: 'single', sourceUrl: response.finalUrl, candidates: [candidate] };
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
  extractOrcid,
  normalizeInputUrl,
  downloadPdfIfPublic,
};
