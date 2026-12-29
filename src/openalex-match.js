'use strict';

const { query } = require('./db');

function normalizeDoi(value) {
  return String(value || '')
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/[.\s]+$/, '')
    .toLowerCase();
}

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function titleSimilarity(a, b) {
  const left = normalizeTitle(a);
  const right = normalizeTitle(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const leftTokens = new Set(left.split(' ').filter(Boolean));
  const rightTokens = new Set(right.split(' ').filter(Boolean));
  let overlap = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) overlap += 1;
  }
  return (2 * overlap) / (leftTokens.size + rightTokens.size);
}

function authorHit(paperAuthors, work) {
  const names = (work.authorships || [])
    .map((entry) => String((entry.author && entry.author.display_name) || '').toLowerCase())
    .filter(Boolean);
  if (!names.length) return false;
  const paper = (paperAuthors || []).map((name) => String(name).toLowerCase());
  return paper.some((author) => {
    const surname = author.split(/\s+/).filter(Boolean).pop();
    return surname && surname.length > 2 && names.some((name) => name.includes(surname));
  });
}

function yearOfPaper(paper) {
  if (paper.publication_year && /^\d{4}$/.test(String(paper.publication_year))) {
    return Number(paper.publication_year);
  }
  const stamp = paper.published_at || paper.created_at;
  if (!stamp) return null;
  const year = Number(String(stamp).slice(0, 4));
  return Number.isFinite(year) ? year : null;
}

function openalexIdFromWork(work) {
  const raw = String((work && (work.id || work.ids && work.ids.openalex)) || '');
  const match = raw.match(/W\d+/i);
  return match ? match[0].toUpperCase() : '';
}

function openalexUrl(config, path) {
  const params = new URLSearchParams();
  if (config.openalex && config.openalex.mailto) params.set('mailto', config.openalex.mailto);
  if (config.openalex && config.openalex.apiKey) params.set('api_key', config.openalex.apiKey);
  const qs = params.toString();
  return `https://api.openalex.org/${path}${qs ? `?${qs}` : ''}`;
}

async function fetchJson(fetcher, url) {
  const response = await fetcher.fetchUrl(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'repozitorium.hu (mailto:repozitorium@jovogazdasag.eu)' },
    maxBytes: 2 * 1024 * 1024,
  });
  if (response.status !== 200) return null;
  try {
    return JSON.parse(response.buffer.toString('utf8'));
  } catch {
    return null;
  }
}

async function matchOpenAlex(fetcher, config, paper) {
  const authors = Array.isArray(paper.authors_json) ? paper.authors_json : JSON.parse(paper.authors_json || '[]');
  const doi = normalizeDoi(paper.doi);
  try {
    if (doi) {
      const work = await fetchJson(fetcher, openalexUrl(config, `works/doi:${encodeURIComponent(doi)}`));
      const id = openalexIdFromWork(work);
      if (id) return { openalex_id: id, method: 'doi' };
    }
    const year = yearOfPaper(paper);
    const search = encodeURIComponent(String(paper.title || '').slice(0, 300));
    const listed = await fetchJson(fetcher, openalexUrl(config, `works?search=${search}&per-page=10`));
    const results = (listed && listed.results) || [];
    let best = null;
    for (const work of results) {
      const sim = titleSimilarity(work.title || work.display_name || '', paper.title);
      const workYear = Number(work.publication_year);
      const yearOk = !year || !workYear || Math.abs(year - workYear) <= 1;
      if (sim >= 0.92 && yearOk && authorHit(authors, work)) {
        if (!best || sim > best.sim) best = { work, sim };
      }
    }
    if (best) {
      const id = openalexIdFromWork(best.work);
      if (id) return { openalex_id: id, method: 'title-author-year', similarity: best.sim };
    }
  } catch (err) {
    console.error('OpenAlex match failed', err.message || err);
  }
  return { openalex_id: '', method: 'none' };
}

async function storeOpenAlexMatch(fetcher, config, paper) {
  if (!paper || !paper.openalex_declaration) return '';
  const match = await matchOpenAlex(fetcher, config, paper);
  if (match.openalex_id) {
    await query(`UPDATE papers SET openalex_id = :id WHERE id = :paper`, {
      id: match.openalex_id,
      paper: paper.id,
    });
  }
  return match.openalex_id;
}

module.exports = {
  normalizeDoi,
  titleSimilarity,
  matchOpenAlex,
  storeOpenAlexMatch,
  openalexIdFromWork,
};
