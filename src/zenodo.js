'use strict';

const { query } = require('./db');
const { nowSql } = require('./crypto-util');
const { authorList, formatDate, cleanDoi } = require('./citations');

const USER_AGENT = 'repozitorium.hu/0.1 (+https://repozitorium.hu; mailto:repozitorium@jovogazdasag.eu)';
const LANGUAGE_TO_ZEN = {
  en: 'eng',
  hu: 'hun',
  de: 'deu',
  fr: 'fra',
  es: 'spa',
  it: 'ita',
  la: 'lat',
  pl: 'pol',
  ro: 'ron',
  sk: 'slk',
  cs: 'ces',
  hr: 'hrv',
  sr: 'srp',
  sl: 'slv',
  uk: 'ukr',
  ru: 'rus',
  zh: 'zho',
  ja: 'jpn',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function zenodoBaseUrl(config) {
  const override = String((config.zenodo && config.zenodo.baseUrl) || '').replace(/\/$/, '');
  if (override) return override;
  if (config.zenodo && config.zenodo.sandbox) return 'https://sandbox.zenodo.org';
  return 'https://zenodo.org';
}

function looksLikeWorkingPaper(paper) {
  const haystack = `${paper.title || ''} ${paper.source_citation || ''} ${paper.abstract || ''}`;
  return /working\s*paper|m[uű]helytanulm[aá]ny|discussion\s*paper/i.test(haystack);
}

function zenodoCreatorName(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return 'Unknown';
  if (parts.length === 1) return parts[0];
  const family = parts.pop();
  return `${family}, ${parts.join(' ')}`;
}

function publicationType(paper) {
  if (looksLikeWorkingPaper(paper)) return 'workingpaper';
  if (String(paper.source_citation || '').trim()) return 'article';
  return 'preprint';
}

function zenodoLanguage(paper) {
  const raw = String(paper.paper_language || '')
    .trim()
    .toLowerCase();
  if (!raw) return '';
  if (LANGUAGE_TO_ZEN[raw]) return LANGUAGE_TO_ZEN[raw];
  if (/^[a-z]{3}$/.test(raw)) return raw;
  if (raw.startsWith('magyar') || raw.startsWith('hungar')) return 'hun';
  if (raw.startsWith('angol') || raw.startsWith('english')) return 'eng';
  return '';
}

function landingUrl(config, publicId) {
  return `${String(config.appUrl || '').replace(/\/$/, '')}/papers/${publicId}`;
}

function withdrawalUrl(config, publicId) {
  return `${String(config.appUrl || '').replace(/\/$/, '')}/withdrawn/${publicId}`;
}

function creatorsFor(paper, submitter) {
  const authors = authorList(paper);
  const names = authors.length ? authors : [submitter && submitter.display_name].filter(Boolean);
  const orcid = submitter && String(submitter.orcid || '').trim();
  const submitterName = submitter && String(submitter.display_name || '').trim().toLowerCase();
  return names.map((name, index) => {
    const creator = { name: zenodoCreatorName(name) };
    const matchesSubmitter = submitterName && String(name).trim().toLowerCase() === submitterName;
    if (orcid && (matchesSubmitter || (index === 0 && names.length === 1))) {
      creator.orcid = orcid.replace(/^https?:\/\/orcid\.org\//i, '');
    }
    if (submitter && submitter.affiliation && (matchesSubmitter || index === 0)) {
      creator.affiliation = submitter.affiliation;
    }
    return creator;
  });
}

function metadataForPaper(config, paper, submitter) {
  const keywords = String(paper.keywords || '')
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const language = zenodoLanguage(paper);
  const metadata = {
    title: paper.title,
    upload_type: 'publication',
    publication_type: publicationType(paper),
    publication_date: formatDate(paper.published_at || paper.updated_at || new Date()),
    description: paper.abstract || paper.title,
    creators: creatorsFor(paper, submitter),
    access_right: 'open',
    license: 'cc-by-4.0',
    keywords,
    related_identifiers: [
      {
        identifier: landingUrl(config, paper.public_id),
        relation: 'isIdenticalTo',
        resource_type: 'publication-preprint',
      },
    ],
  };
  if (language) metadata.language = language;
  return metadata;
}

function withdrawnMetadata(config, paper, notice) {
  const metadata = metadataForPaper(config, paper, null);
  const title = String(paper.title || notice.title || '');
  metadata.title = title.startsWith('[WITHDRAWN]') ? title : `[WITHDRAWN] ${title}`;
  const noticeUrl = withdrawalUrl(config, paper.public_id || notice.paper_public_id);
  metadata.notes = `This paper was withdrawn by the author. The withdrawal notice is at ${noticeUrl}. The PDF is no longer available from repozitorium.hu.`;
  metadata.description = `${metadata.notes} ${paper.abstract || ''}`.trim();
  metadata.related_identifiers = [
    {
      identifier: noticeUrl,
      relation: 'isObsoletedBy',
    },
    {
      identifier: landingUrl(config, paper.public_id || notice.paper_public_id),
      relation: 'isIdenticalTo',
    },
  ];
  const day = formatDate(notice.withdrawn_at || new Date());
  metadata.dates = [{ start: day, end: day, type: 'Withdrawn', description: 'Withdrawn by the author' }];
  return metadata;
}

function createZenodoClient(config, fetchImpl) {
  const fetchFn = fetchImpl || globalThis.fetch;
  const token = (config.zenodo && config.zenodo.token) || '';
  const base = zenodoBaseUrl(config);
  const retryDelayMs = config.zenodo && Number.isFinite(config.zenodo.retryDelayMs) ? config.zenodo.retryDelayMs : 250;
  const attempts = (config.zenodo && config.zenodo.attempts) || 3;

  async function request(method, url, { json, body, headers } = {}) {
    if (!token) {
      const err = new Error('ZENODO_TOKEN is not configured');
      err.code = 'zenodo_token_missing';
      throw err;
    }
    const target = url.startsWith('http') ? url : `${base}${url}`;
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await fetchFn(target, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            'User-Agent': USER_AGENT,
            ...(json ? { 'Content-Type': 'application/json' } : {}),
            ...(headers || {}),
          },
          body: json ? JSON.stringify(json) : body,
        });
        const text = await response.text();
        let data = null;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = { raw: text };
          }
        }
        if (!response.ok) {
          const err = new Error(`Zenodo ${method} ${target} failed with ${response.status}`);
          err.status = response.status;
          err.body = data;
          throw err;
        }
        return { status: response.status, data };
      } catch (err) {
        lastError = err;
        const retryable = !err.status || err.status >= 500 || err.status === 429;
        if (!retryable || attempt === attempts) throw err;
        if (retryDelayMs) await sleep(retryDelayMs * attempt);
      }
    }
    throw lastError;
  }

  return {
    base,
    request,
    async createDeposition() {
      const result = await request('POST', '/api/deposit/depositions', { json: {} });
      return result.data;
    },
    async getDeposition(id) {
      const result = await request('GET', `/api/deposit/depositions/${id}`);
      return result.data;
    },
    async updateMetadata(id, metadata) {
      const result = await request('PUT', `/api/deposit/depositions/${id}`, { json: { metadata } });
      return result.data;
    },
    async uploadFile(bucketUrl, filename, buffer) {
      const result = await request('PUT', `${String(bucketUrl).replace(/\/$/, '')}/${encodeURIComponent(filename)}`, {
        body: buffer,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      return result.data;
    },
    async publish(id) {
      const result = await request('POST', `/api/deposit/depositions/${id}/actions/publish`);
      return result.data;
    },
    async edit(id) {
      const result = await request('POST', `/api/deposit/depositions/${id}/actions/edit`);
      return result.data;
    },
    async discard(id) {
      const result = await request('POST', `/api/deposit/depositions/${id}/actions/discard`);
      return result.data;
    },
    async deleteDraft(id) {
      await request('DELETE', `/api/deposit/depositions/${id}`);
    },
  };
}

async function loadSubmitter(paper) {
  if (!paper.submitter_id) return null;
  const rows = await query(`SELECT id, display_name, orcid, affiliation FROM users WHERE id = :id`, {
    id: paper.submitter_id,
  });
  return rows[0] || null;
}

async function setZenodoState(paperId, fields) {
  await query(
    `UPDATE papers SET zenodo_status = :status, zenodo_error = :error, zenodo_attempts = :attempts,
       zenodo_deposition_id = :deposition, zenodo_record_id = :record, zenodo_doi = :zenodo_doi,
       doi = :doi, zenodo_updated_at = :now, updated_at = :now
     WHERE id = :id`,
    {
      status: fields.status,
      error: fields.error || null,
      attempts: fields.attempts,
      deposition: fields.depositionId || '',
      record: fields.recordId || '',
      zenodo_doi: fields.zenodoDoi || '',
      doi: fields.doi || '',
      now: nowSql(),
      id: paperId,
    }
  );
}

async function mintDoiForPaper(config, storage, paper, options = {}) {
  const current = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
  if (!current || current.status !== 'published') return { skipped: true, reason: 'not_published' };
  if (cleanDoi(current.doi) || cleanDoi(current.zenodo_doi)) {
    if (!cleanDoi(current.doi) && cleanDoi(current.zenodo_doi)) {
      await query(`UPDATE papers SET doi = :doi, zenodo_status = 'published', updated_at = :now WHERE id = :id`, {
        doi: cleanDoi(current.zenodo_doi),
        now: nowSql(),
        id: current.id,
      });
    }
    return { skipped: true, reason: 'already_has_doi', doi: cleanDoi(current.doi || current.zenodo_doi) };
  }
  if (current.doi_declaration !== 'no_doi' || !current.zenodo_consent) {
    return { skipped: true, reason: 'no_consent' };
  }

  const client = options.client || createZenodoClient(config, options.fetch);
  const attempts = Number(current.zenodo_attempts || 0) + 1;
  await query(
    `UPDATE papers SET zenodo_status = 'publishing', zenodo_attempts = :attempts, zenodo_updated_at = :now, updated_at = :now
     WHERE id = :id`,
    { attempts, now: nowSql(), id: current.id }
  );

  try {
    let depositionId = String(current.zenodo_deposition_id || '');
    let deposition = null;
    if (depositionId) {
      deposition = await client.getDeposition(depositionId);
    } else {
      deposition = await client.createDeposition();
      depositionId = String(deposition.id);
      await query(`UPDATE papers SET zenodo_deposition_id = :id, zenodo_updated_at = :now WHERE id = :paper`, {
        id: depositionId,
        now: nowSql(),
        paper: current.id,
      });
    }

    if (deposition.submitted && (deposition.doi || (deposition.metadata && deposition.metadata.doi))) {
      const doi = cleanDoi(deposition.doi || deposition.metadata.doi);
      await setZenodoState(current.id, {
        status: 'published',
        error: null,
        attempts,
        depositionId,
        recordId: String(deposition.record_id || deposition.id || ''),
        zenodoDoi: doi,
        doi,
      });
      return { minted: true, doi, recordId: String(deposition.record_id || ''), reused: true };
    }

    const pdf = current.storage_key ? await storage.get(current.storage_folder, current.storage_key) : null;
    if (!pdf) throw new Error('Published PDF is missing');
    const filename = current.original_filename && /\.pdf$/i.test(current.original_filename) ? current.original_filename : 'paper.pdf';
    const existingFiles = Array.isArray(deposition.files) ? deposition.files : [];
    if (!existingFiles.length) {
      const bucket = deposition.links && deposition.links.bucket;
      if (!bucket) throw new Error('Zenodo deposition has no file bucket');
      await client.uploadFile(bucket, filename.replace(/[^\w.\-]+/g, '_'), pdf);
    }

    const submitter = await loadSubmitter(current);
    await client.updateMetadata(depositionId, metadataForPaper(config, current, submitter));
    const published = await client.publish(depositionId);
    const doi = cleanDoi(published.doi || (published.metadata && published.metadata.doi));
    if (!doi) throw new Error('Zenodo publish did not return a DOI');
    await setZenodoState(current.id, {
      status: 'published',
      error: null,
      attempts,
      depositionId,
      recordId: String(published.record_id || published.id || ''),
      zenodoDoi: doi,
      doi,
    });
    return { minted: true, doi, recordId: String(published.record_id || '') };
  } catch (err) {
    await query(
      `UPDATE papers SET zenodo_status = 'failed', zenodo_error = :error, zenodo_attempts = :attempts,
         zenodo_updated_at = :now, updated_at = :now WHERE id = :id`,
      {
        error: String(err.message || err).slice(0, 2000),
        attempts,
        now: nowSql(),
        id: current.id,
      }
    );
    return { failed: true, error: err.message || String(err) };
  }
}

async function markZenodoWithdrawn(config, snapshot, notice, options = {}) {
  const depositionId = String(snapshot.zenodo_deposition_id || '');
  const recordId = String(snapshot.zenodo_record_id || '');
  if (!depositionId && !recordId) return { skipped: true, reason: 'no_zenodo_record' };
  const client = options.client || createZenodoClient(config, options.fetch);
  const id = depositionId || recordId;
  let deposition = await client.getDeposition(id);
  if (!deposition.submitted) {
    await client.deleteDraft(id);
    return { deletedDraft: true };
  }
  if (deposition.state !== 'inprogress') {
    try {
      deposition = await client.edit(id);
    } catch (err) {
      if (err.status !== 400) throw err;
      deposition = await client.getDeposition(id);
    }
  }
  await client.updateMetadata(id, withdrawnMetadata(config, snapshot, notice));
  const published = await client.publish(id);
  return {
    updated: true,
    doi: cleanDoi(published.doi || snapshot.zenodo_doi || snapshot.doi),
    recordId: String(published.record_id || recordId || id),
  };
}

async function retryFailedZenodoMints(config, storage, options = {}) {
  const rows = await query(
    `SELECT * FROM papers
     WHERE status = 'published' AND doi_declaration = 'no_doi' AND zenodo_consent = 1
       AND (doi = '' OR doi IS NULL) AND zenodo_status IN ('pending', 'failed', 'publishing')`
  );
  const results = [];
  for (const paper of rows) {
    results.push({ paperId: paper.id, ...(await mintDoiForPaper(config, storage, paper, options)) });
  }
  return results;
}

function startZenodoRetrySchedule(config, storage, options = {}, intervalMs = 15 * 60 * 1000) {
  const timer = setInterval(() => {
    retryFailedZenodoMints(config, storage, options).catch((err) => {
      console.error('Zenodo retry failed', err.message || err);
    });
  }, intervalMs);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = {
  createZenodoClient,
  mintDoiForPaper,
  markZenodoWithdrawn,
  retryFailedZenodoMints,
  startZenodoRetrySchedule,
  metadataForPaper,
  withdrawnMetadata,
  zenodoBaseUrl,
  zenodoCreatorName,
};
