'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const { loadConfig } = require('./config');
const { createPool, query, migrate } = require('./db');
const {
  randomToken,
  sha256,
  hashPassword,
  verifyPassword,
  publicId,
  nowSql,
  addHoursSql,
  addMonthsSql,
} = require('./crypto-util');
const { t, normalizeLocale } = require('./i18n');
const { readLegal, renderMarkdown, escapeHtml } = require('./legal');
const { createMailer } = require('./mail');
const { runRetentionCleanup, startRetentionSchedule } = require('./retention');
const { createStorage } = require('./storage');
const { suggestedCitation, bibtex, ris, endnote, authorList, formatDate, citationMetaTags } = require('./citations');
const {
  assertScore,
  combineScores,
  modelsDisagree,
  mergeFindings,
  citationCheckerFromRuns,
  citationCheckerFromResult,
} = require('./screening');
const { layout, paperList, scoreTable, statusLabel, detailedAnalysis, analysisVisibilityNotice, processDiagram, doiDeclarationFields } = require('./html');
const { anchor, linkifyEscaped } = require('./links');
const { createSafeFetcher, SafeFetchError } = require('./safe-fetch');
const { discoverPublications, materializeCandidate, optionalHttpUrl, safeHttpUrl } = require('./import-publications');
const { persistConsentRecord } = require('./consent-archive');
const { declarationRecord } = require('./openalex-declaration');
const { storeOpenAlexMatch } = require('./openalex-match');
const { handleOai, upsertPublishedRecord, markDeletedIfPresent, refreshHarvestRecords } = require('./oai-pmh');
const { pickPublicSummary, parseFindings } = require('./public-summary');
const { readDoiDeclaration } = require('./doi-declaration');
const { mintDoiForPaper, retryFailedZenodoMints, startZenodoRetrySchedule, createZenodoClient } = require('./zenodo');
const { notifyWithdrawal, retryFailedWithdrawalNotifications } = require('./connected-repositories');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

function isPdf(buffer) {
  return buffer && buffer.length >= 5 && buffer.slice(0, 5).toString() === '%PDF-';
}

function parseAuthors(value) {
  return String(value || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function cookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.forceHttps || config.appUrl.startsWith('https://'),
    path: '/',
  };
}

async function createApp(options = {}) {
  const config = options.config || loadConfig();
  if (!config.previewMode) {
    if (!config.sessionSecret) throw new Error('SESSION_SECRET is required');
    if (!config.screeningApiToken) throw new Error('SCREENING_API_TOKEN is required');
  }

  createPool(config);
  await migrate();
  await refreshHarvestRecords(config);
  await runRetentionCleanup();
  startRetentionSchedule();
  const mailer = createMailer(config);
  const storage = createStorage(config);
  const fetcher = options.safeFetch || createSafeFetcher();
  const zenodoFetch = options.zenodoFetch;
  const zenodoClient = options.zenodoClient || (zenodoFetch ? createZenodoClient(config, zenodoFetch) : null);
  const zenodoOptions = { fetch: zenodoFetch, client: zenodoClient };
  await retryFailedZenodoMints(config, storage, zenodoOptions);
  await retryFailedWithdrawalNotifications(config, zenodoOptions);
  if (!options.skipBackgroundJobs && !config.previewMode) startZenodoRetrySchedule(config, storage, zenodoOptions);
  const driveArchive = options.driveArchive;
  const app = express();

  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/css', express.static(path.join(config.root, 'public', 'css')));
  app.use('/js', express.static(path.join(config.root, 'public', 'js')));

  app.use((req, res, next) => {
    if (config.forceHttps) {
      const proto = req.headers['x-forwarded-proto'] || req.protocol;
      if (proto !== 'https') {
        return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
      }
    }
    next();
  });

  app.use(async (req, res, next) => {
    try {
      if (req.path === '/oai') {
        req.locale = 'hu';
        req.user = null;
        req.session = null;
        req.flash = '';
        return next();
      }
      const langQuery = req.query.lang;
      if (langQuery) {
        res.cookie('repo_lang', normalizeLocale(langQuery), { sameSite: 'lax', path: '/' });
        req.locale = normalizeLocale(langQuery);
      } else {
        req.locale = normalizeLocale(req.cookies.repo_lang);
      }

      req.user = null;
      req.session = null;
      const token = req.cookies.repo_session;
      if (token) {
        const rows = await query(
          `SELECT s.*, u.id AS uid, u.email, u.email_verified_at, u.display_name, u.mtmt_id, u.mtmt_url,
                  u.orcid, u.affiliation, u.show_email_public, u.deleted_at
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = :hash AND s.expires_at > :now AND u.deleted_at IS NULL`,
          { hash: sha256(token), now: nowSql() }
        );
        if (rows[0]) {
          req.session = rows[0];
          req.user = {
            id: rows[0].uid,
            email: rows[0].email,
            email_verified_at: rows[0].email_verified_at,
            display_name: rows[0].display_name,
            mtmt_id: rows[0].mtmt_id,
            mtmt_url: rows[0].mtmt_url,
            orcid: rows[0].orcid,
            affiliation: rows[0].affiliation,
            show_email_public: rows[0].show_email_public,
          };
        }
      }
      req.flash = req.cookies.repo_flash || '';
      if (req.flash) res.clearCookie('repo_flash');
      next();
    } catch (err) {
      next(err);
    }
  });

  function page(req, res, title, body, head) {
    res.type('html').send(
      layout({
        locale: req.locale,
        title,
        user: req.user,
        config,
        csrf: req.session ? req.session.csrf_token : '',
        body,
        flash: req.flash,
        head,
      })
    );
  }

  function setFlash(res, message) {
    res.cookie('repo_flash', message, { sameSite: 'lax', path: '/' });
  }

  function requireCsrf(req, res) {
    const sent = req.body._csrf || req.headers['x-csrf-token'];
    if (!req.session || sent !== req.session.csrf_token) {
      res.status(403).send(t(req.locale, 'csrfError'));
      return false;
    }
    return true;
  }

  function readSourceUrlField(value) {
    return optionalHttpUrl(value);
  }

  function storedSourceUrl(value) {
    const checked = optionalHttpUrl(value);
    return checked.ok && checked.url ? checked.url : null;
  }

  function storedSourceCitation(value) {
    const text = String(value || '').trim();
    return text ? text.slice(0, 8000) : null;
  }

  function sourceLinkHtml(locale, url) {
    const safe = safeHttpUrl(url);
    if (!safe) return '';
    return `<div><dt>${escapeHtml(t(locale, 'sourceLink'))}</dt><dd>${anchor(safe, safe, { appUrl: config.appUrl })}</dd></div>`;
  }

  function citationCopyHtml(locale, text, copyId) {
    const citation = String(text || '').trim();
    if (!citation) return '';
    return `<p id="${escapeHtml(copyId)}">${linkifyEscaped(escapeHtml(citation), config.appUrl)}</p>
      <div class="actions"><button type="button" class="button secondary copy-button" data-copy-target="${escapeHtml(copyId)}">${escapeHtml(t(locale, 'copyCitation'))}</button></div>`;
  }

  function requireUser(req, res) {
    if (!req.user) {
      res.redirect('/login');
      return false;
    }
    return true;
  }

  function bearer(req) {
    const header = req.headers.authorization || '';
    return header.startsWith('Bearer ') ? header.slice(7) : '';
  }

  function requireScreeningAuth(req, res) {
    const token = bearer(req);
    if (!token || token !== config.screeningApiToken) {
      res.status(401).json({ error: 'unauthorized' });
      return false;
    }
    return true;
  }

  function requireOperatorAuth(req, res) {
    const token = bearer(req) || req.query.token;
    if (!token || token !== config.operatorApiToken) {
      res.status(401).send('unauthorized');
      return false;
    }
    return true;
  }

  async function audit(actor, action, detail) {
    await query(
      `INSERT INTO audit_log (actor, action, detail_json, created_at) VALUES (:actor, :action, :detail, :created)`,
      { actor, action, detail: JSON.stringify(detail || {}), created: nowSql() }
    );
  }

  async function sendVerification(user, locale) {
    const token = randomToken();
    await query(
      `INSERT INTO email_tokens (user_id, token_hash, purpose, expires_at, created_at)
       VALUES (:user, :hash, 'verify', :expires, :created)`,
      { user: user.id, hash: sha256(token), expires: addHoursSql(48), created: nowSql() }
    );
    const url = `${config.appUrl.replace(/\/$/, '')}/verify?token=${token}`;
    const subject = locale === 'en' ? 'Verify your repozitorium.hu email' : 'Erősítse meg a repozitorium.hu e-mail-címét';
    const text =
      locale === 'en'
        ? `Open this link to verify your email address:\n${url}\n`
        : `Az e-mail-cím megerősítéséhez nyissa meg ezt a hivatkozást:\n${url}\n`;
    await mailer.send({ to: user.email, subject, text });
  }

  async function loadPaperByPublicId(publicIdValue) {
    const rows = await query(`SELECT * FROM papers WHERE public_id = :id`, { id: publicIdValue });
    return rows[0] || null;
  }

  async function loadResult(paperId) {
    const rows = await query(`SELECT * FROM screening_results WHERE paper_id = :id`, { id: paperId });
    return rows[0] || null;
  }

  async function loadPublicScores(paperId) {
    const rows = await query(
      `SELECT citation_accuracy, originality, methodology, overall, findings_json
       FROM screening_results WHERE paper_id = :id`,
      { id: paperId }
    );
    return rows[0] || null;
  }

  async function loadLatestRuns(paperId) {
    const jobRows = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id ORDER BY id DESC`, { id: paperId });
    const job = jobRows[0];
    if (!job) return [];
    return query(
      `SELECT model_name, citation_accuracy, originality, methodology, findings_json
       FROM screening_model_runs WHERE job_id = :id ORDER BY id`,
      { id: job.id }
    );
  }

  function openalexHref(openalexId) {
    const id = String(openalexId || '').replace(/^https?:\/\/openalex.org\//i, '');
    if (!/^W\d+$/i.test(id)) return '';
    return `https://openalex.org/${id.toUpperCase()}`;
  }

  async function finalizeScreening(job, paper) {
    const runs = await query(`SELECT * FROM screening_model_runs WHERE job_id = :id ORDER BY id`, { id: job.id });
    if (runs.length < 2) return;
    if (config.disagreementThreshold === null || !config.scoreCombination) {
      await query(`UPDATE screening_jobs SET status = 'awaiting_configuration' WHERE id = :id`, { id: job.id });
      return;
    }
    const disagree = modelsDisagree(runs.slice(0, 2), config.disagreementThreshold);
    if (runs.length === 2 && disagree) {
      await query(`UPDATE screening_jobs SET status = 'awaiting_third_model' WHERE id = :id`, { id: job.id });
      await query(`UPDATE papers SET status = 'awaiting_third_model', updated_at = :now WHERE id = :id`, {
        now: nowSql(),
        id: paper.id,
      });
      return;
    }
    if (runs.length >= 3 && modelsDisagree(runs, config.disagreementThreshold)) {
      await query(
        `UPDATE screening_jobs SET status = 'referred_to_owner', referred_to_owner = 1 WHERE id = :id`,
        { id: job.id }
      );
      await query(`UPDATE papers SET status = 'referred_to_owner', updated_at = :now WHERE id = :id`, {
        now: nowSql(),
        id: paper.id,
      });
      return;
    }
    const currentPapers = await query(`SELECT id, status, deleted_at FROM papers WHERE id = :id`, { id: paper.id });
    if (!currentPapers[0] || currentPapers[0].deleted_at || ['deleted', 'withdrawn'].includes(currentPapers[0].status)) {
      return;
    }
    const combined = combineScores(runs, config.scoreCombination);
    const findings = mergeFindings(runs);
    await query(
      `INSERT INTO screening_results
        (paper_id, job_id, citation_accuracy, originality, methodology, overall, findings_json, is_public, created_at)
       VALUES (:paper, :job, :citation, :originality, :methodology, :overall, :findings, 0, :created)
       ON DUPLICATE KEY UPDATE citation_accuracy = VALUES(citation_accuracy), originality = VALUES(originality),
         methodology = VALUES(methodology), overall = VALUES(overall), findings_json = VALUES(findings_json)`,
      {
        paper: paper.id,
        job: job.id,
        citation: combined.citation_accuracy,
        originality: combined.originality,
        methodology: combined.methodology,
        overall: combined.overall,
        findings: JSON.stringify(findings),
        created: nowSql(),
      }
    );
    await storage.move(paper.storage_folder, 'awaiting_confirmation', paper.storage_key);
    await query(
      `UPDATE papers SET status = 'awaiting_author', storage_folder = 'awaiting_confirmation', updated_at = :now WHERE id = :id`,
      { now: nowSql(), id: paper.id }
    );
    await query(`UPDATE screening_jobs SET status = 'completed', completed_at = :now WHERE id = :id`, {
      now: nowSql(),
      id: job.id,
    });
    if (paper.submitter_id) {
      const users = await query(`SELECT email FROM users WHERE id = :id`, { id: paper.submitter_id });
      if (users[0]) {
        await mailer.send({
          to: users[0].email,
          subject: 'repozitorium.hu screening result / vizsgálati eredmény',
          text: `The private screening result for "${paper.title}" is ready in your account.\nA(z) "${paper.title}" nem nyilvános vizsgálati eredménye elérhető a fiókjában.\n`,
        });
      }
    }
  }

  app.get('/lang/:code', (req, res) => {
    res.cookie('repo_lang', normalizeLocale(req.params.code), { sameSite: 'lax', path: '/' });
    res.redirect(req.get('referer') || '/');
  });

  app.get('/', async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim();
      const papers = q
        ? await query(
            `SELECT * FROM papers WHERE status = 'published' AND deleted_at IS NULL
             AND (title LIKE :q OR abstract LIKE :q OR keywords LIKE :q OR authors_json LIKE :q)
             ORDER BY published_at DESC LIMIT 50`,
            { q: `%${q}%` }
          )
        : await query(
            `SELECT * FROM papers WHERE status = 'published' AND deleted_at IS NULL ORDER BY published_at DESC LIMIT 12`
          );
      const body = `
        ${q ? '' : processDiagram(req.locale)}
        <h1 id="page-title">${escapeHtml(q ? t(req.locale, 'homeSearchResults') : t(req.locale, 'homeTitle'))}</h1>
        <search class="search-bar">
          <form method="get" action="/papers">
            <div class="field">
              <label for="q">${escapeHtml(t(req.locale, 'searchLabel'))}</label>
              <input id="q" type="search" name="q" value="${escapeHtml(q)}" placeholder="${escapeHtml(t(req.locale, 'searchPlaceholder'))}">
            </div>
            <button class="primary" type="submit">${escapeHtml(t(req.locale, 'searchSubmit'))}</button>
          </form>
        </search>
        ${paperList(req.locale, papers, 'h2')}`;
      page(req, res, t(req.locale, 'homeTitle'), body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/papers', async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim();
      const papers = q
        ? await query(
            `SELECT * FROM papers WHERE status = 'published' AND deleted_at IS NULL
             AND (title LIKE :q OR abstract LIKE :q OR keywords LIKE :q OR authors_json LIKE :q)
             ORDER BY published_at DESC`,
            { q: `%${q}%` }
          )
        : await query(`SELECT * FROM papers WHERE status = 'published' AND deleted_at IS NULL ORDER BY published_at DESC`);
      const body = `
        <h1>${escapeHtml(t(req.locale, 'navPapers'))}</h1>
        <search class="search-bar">
          <form method="get" action="/papers">
            <div class="field">
              <label for="q">${escapeHtml(t(req.locale, 'searchLabel'))}</label>
              <input id="q" type="search" name="q" value="${escapeHtml(q)}">
            </div>
            <button class="primary" type="submit">${escapeHtml(t(req.locale, 'searchSubmit'))}</button>
          </form>
        </search>
        ${paperList(req.locale, papers, 'h2')}`;
      page(req, res, t(req.locale, 'navPapers'), body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/papers/:publicId', async (req, res, next) => {
    try {
      const paper = await loadPaperByPublicId(req.params.publicId);
      if (!paper) {
        const notices = await query(`SELECT paper_public_id FROM withdrawal_notices WHERE paper_public_id = :id`, {
          id: req.params.publicId,
        });
        if (notices[0]) return res.redirect(`/withdrawn/${notices[0].paper_public_id}`);
        return page(req, res, t(req.locale, 'notFound'), `<h1>${escapeHtml(t(req.locale, 'notFound'))}</h1>`);
      }
      if (paper.status === 'withdrawn') return res.redirect(`/withdrawn/${paper.public_id}`);
      if (paper.status !== 'published') {
        return res.status(404).send(layout({
          locale: req.locale, title: t(req.locale, 'notFound'), user: req.user, config,
          csrf: req.session ? req.session.csrf_token : '', body: `<h1>${escapeHtml(t(req.locale, 'notFound'))}</h1>`,
        }));
      }
      const result = await loadPublicScores(paper.id);
      const publicSummary = result ? pickPublicSummary(result.findings_json, req.locale) : '';
      const analysisPublic = Boolean(paper.analysis_public);
      const runs = analysisPublic ? await loadLatestRuns(paper.id) : [];
      const example = paper.is_example ? `<p class="meta">${escapeHtml(t(req.locale, 'exampleBadge'))}</p>` : '';
      const doiHref = paper.doi ? `https://doi.org/${paper.doi.replace(/^https?:\/\/doi.org\//, '')}` : '';
      const doi = paper.doi
        ? `<div><dt>${escapeHtml(t(req.locale, 'doiLabel'))}</dt><dd>${anchor(doiHref, paper.doi)}</dd></div>`
        : '';
      const openalexLink = paper.openalex_declaration && paper.openalex_id ? openalexHref(paper.openalex_id) : '';
      const body = `
        <article class="paper-page">
          <div class="paper-main">
            <h1>${escapeHtml(paper.title)}</h1>
            ${example}
            <p class="meta">${escapeHtml(authorList(paper).join(', '))}</p>
            <h2>${escapeHtml(t(req.locale, 'abstract'))}</h2>
            <p>${escapeHtml(paper.abstract)}</p>
            <p class="meta">${escapeHtml(t(req.locale, 'keywords'))}: ${escapeHtml(paper.keywords)}</p>
            <h2>${escapeHtml(t(req.locale, 'scoresTitle'))}</h2>
            ${analysisVisibilityNotice(req.locale, analysisPublic ? 'publicMade' : 'public')}
            ${scoreTable(req.locale, result)}
            ${
              publicSummary
                ? `<h2>${escapeHtml(t(req.locale, 'publicSummaryTitle'))}</h2><p>${escapeHtml(publicSummary)}</p>`
                : ''
            }
            ${
              analysisPublic
                ? detailedAnalysis(req.locale, runs, citationCheckerFromResult(result) || citationCheckerFromRuns(runs), {
                    publicView: true,
                  })
                : ''
            }
            <h2>${escapeHtml(t(req.locale, 'references'))}</h2>
            <p>${linkifyEscaped(escapeHtml(paper.references_text), config.appUrl)}</p>
          </div>
          <aside class="paper-side">
            <div class="actions">
              ${anchor(`/papers/${paper.public_id}/download`, t(req.locale, 'download'), { className: 'button', newTab: true })}
              ${anchor(`/papers/${paper.public_id}/file`, t(req.locale, 'openPdf'), { className: 'button secondary', newTab: true })}
            </div>
            <h2>${escapeHtml(t(req.locale, 'suggestedCitation'))}</h2>
            ${citationCopyHtml(req.locale, suggestedCitation(config, paper, req.locale), 'suggested-citation')}
            ${
              paper.source_citation
                ? `<h2>${escapeHtml(t(req.locale, 'exactCitation'))}</h2>
            ${citationCopyHtml(req.locale, paper.source_citation, 'exact-citation')}`
                : ''
            }
            <div class="actions">
              <a class="button secondary" href="/papers/${escapeHtml(paper.public_id)}/cite/endnote">${escapeHtml(t(req.locale, 'citeEndnote'))}</a>
              <a class="button secondary" href="/papers/${escapeHtml(paper.public_id)}/cite/bibtex">${escapeHtml(t(req.locale, 'citeBibtex'))}</a>
              <a class="button secondary" href="/papers/${escapeHtml(paper.public_id)}/cite/ris">${escapeHtml(t(req.locale, 'citeRis'))}</a>
            </div>
            <dl class="meta-list">
              <div><dt>${escapeHtml(t(req.locale, 'authors'))}</dt><dd>${escapeHtml(authorList(paper).join(', '))}</dd></div>
              <div><dt>${escapeHtml(t(req.locale, 'field'))}</dt><dd>${escapeHtml(paper.academic_field)}</dd></div>
              <div><dt>${escapeHtml(t(req.locale, 'posted'))}</dt><dd>${escapeHtml(formatDate(paper.published_at))}</dd></div>
              <div><dt>${escapeHtml(t(req.locale, 'licenseLabel'))}</dt><dd>${anchor('https://creativecommons.org/licenses/by/4.0/', t(req.locale, 'licenseLink'))}</dd></div>
              ${doi}
              ${sourceLinkHtml(req.locale, paper.source_url)}
              ${
                openalexLink
                  ? `<div><dt>${escapeHtml(t(req.locale, 'openalexLink'))}</dt><dd>${anchor(openalexLink, openalexLink)}</dd></div>`
                  : ''
              }
            </dl>
          </aside>
        </article>`;
      page(req, res, paper.title, body, citationMetaTags(config, paper));
    } catch (err) {
      next(err);
    }
  });

  async function servePublishedFile(req, res, download) {
    const paper = await loadPaperByPublicId(req.params.publicId);
    if (!paper || paper.status !== 'published' || !paper.storage_key) {
      res.status(404).send(t(req.locale, 'notFound'));
      return;
    }
    const buffer = await storage.get(paper.storage_folder, paper.storage_key);
    if (!buffer) {
      res.status(404).send(t(req.locale, 'notFound'));
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${paper.original_filename || `${paper.public_id}.pdf`}"`
    );
    res.send(buffer);
  }

  app.get('/papers/:publicId/download', (req, res, next) => servePublishedFile(req, res, true).catch(next));
  app.get('/papers/:publicId/file', (req, res, next) => servePublishedFile(req, res, false).catch(next));

  app.get('/papers/:publicId/cite/:format', async (req, res, next) => {
    try {
      const paper = await loadPaperByPublicId(req.params.publicId);
      if (!paper || paper.status !== 'published') return res.status(404).send(t(req.locale, 'notFound'));
      const format = req.params.format;
      const map = {
        bibtex: { body: bibtex(config, paper), type: 'application/x-bibtex', ext: 'bib' },
        ris: { body: ris(config, paper), type: 'application/x-research-info-systems', ext: 'ris' },
        endnote: { body: endnote(config, paper), type: 'application/x-endnote-refer', ext: 'enw' },
      };
      const chosen = map[format];
      if (!chosen) return res.status(404).send(t(req.locale, 'notFound'));
      res.setHeader('Content-Type', `${chosen.type}; charset=utf-8`);
      res.setHeader('Content-Disposition', `attachment; filename="${paper.public_id}.${chosen.ext}"`);
      res.send(chosen.body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/withdrawn/:publicId', async (req, res, next) => {
    try {
      const rows = await query(`SELECT * FROM withdrawal_notices WHERE paper_public_id = :id`, { id: req.params.publicId });
      if (!rows[0]) return res.status(404).send(t(req.locale, 'notFound'));
      const body = `
        <article>
          <h1>${escapeHtml(t(req.locale, 'withdrawnTitle'))}</h1>
          <p>${escapeHtml(rows[0].title)}</p>
          <p class="meta">${escapeHtml(rows[0].author_names)}</p>
          <p>${escapeHtml(t(req.locale, 'withdrawnNotice'))}</p>
        </article>`;
      page(req, res, t(req.locale, 'withdrawnTitle'), body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/authors/:id', async (req, res, next) => {
    try {
      const rows = await query(
        `SELECT id, display_name, mtmt_id, mtmt_url, orcid, affiliation, email, show_email_public
         FROM users WHERE id = :id AND deleted_at IS NULL`,
        { id: req.params.id }
      );
      const author = rows[0];
      if (!author || !author.display_name) return res.status(404).send(t(req.locale, 'notFound'));
      const papers = await query(
        `SELECT * FROM papers WHERE submitter_id = :id AND status = 'published' ORDER BY published_at DESC`,
        { id: author.id }
      );
      const emailLine = author.show_email_public
        ? `<p>${escapeHtml(author.email)}</p>`
        : `<p>${escapeHtml(t(req.locale, 'emailHidden'))}</p>`;
      const orcid = author.orcid
        ? `<p>ORCID: ${anchor(`https://orcid.org/${author.orcid}`, author.orcid)}</p>`
        : '';
      const mtmt = author.mtmt_id
        ? `<p>MTMT: ${escapeHtml(author.mtmt_id)}${author.mtmt_url ? ` — ${anchor(author.mtmt_url, author.mtmt_url)}` : ''}</p>`
        : '';
      const body = `
        <article>
          <h1>${escapeHtml(author.display_name)}</h1>
          <p class="meta">${escapeHtml(author.affiliation)}</p>
          ${mtmt}
          ${orcid}
          ${emailLine}
        </article>
        ${paperList(req.locale, papers, 'h2')}`;
      page(req, res, author.display_name, body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/privacy', (req, res) => {
    const legal = readLegal(config, 'privacy', req.locale);
    const meta = `<p class="meta">${escapeHtml(t(req.locale, 'privacyVersion'))}: ${escapeHtml(config.legal.privacyNoticeVersion)} · ${escapeHtml(t(req.locale, 'privacyDate'))}: ${escapeHtml(config.legal.privacyNoticeDate || t(req.locale, 'privacyDateMissing'))}</p>`;
    const body = `
      <article class="legal">
        ${legal.missing ? `<h1>${escapeHtml(t(req.locale, 'privacyTitle'))}</h1><p>${escapeHtml(t(req.locale, 'legalUnapproved'))}</p>` : renderMarkdown(legal.markdown)}
        ${meta}
      </article>`;
    page(req, res, t(req.locale, 'privacyTitle'), body);
  });

  app.get('/consent', (req, res) => {
    const legal = readLegal(config, 'consent', req.locale);
    const body = `
      <article class="legal">
        ${legal.missing ? `<h1>${escapeHtml(t(req.locale, 'consentTitle'))}</h1><p>${escapeHtml(t(req.locale, 'legalUnapproved'))}</p>` : renderMarkdown(legal.markdown)}
      </article>`;
    page(req, res, t(req.locale, 'consentTitle'), body);
  });

  app.get('/register', (req, res) => {
    const body = `
      <h1>${escapeHtml(t(req.locale, 'registerTitle'))}</h1>
      <form class="stack" method="post" action="/register">
        <div class="field"><label for="display_name">${escapeHtml(t(req.locale, 'displayName'))}</label><input id="display_name" name="display_name" autocomplete="name" required></div>
        <div class="field"><label for="email">${escapeHtml(t(req.locale, 'email'))}</label><input id="email" type="email" name="email" autocomplete="email" required></div>
        <div class="field"><label for="password">${escapeHtml(t(req.locale, 'password'))}</label><input id="password" type="password" name="password" minlength="10" autocomplete="new-password" required aria-describedby="password-hint"></div>
        <p class="hint" id="password-hint">${escapeHtml(t(req.locale, 'passwordHint'))}</p>
        <p><a href="/privacy">${escapeHtml(t(req.locale, 'readPrivacy'))}</a></p>
        <label class="check"><input type="checkbox" name="ack_privacy" value="1" required> ${escapeHtml(t(req.locale, 'privacyAckRegister'))}</label>
        <button class="primary" type="submit">${escapeHtml(t(req.locale, 'createAccount'))}</button>
      </form>
      <p><a href="/login">${escapeHtml(t(req.locale, 'haveAccount'))}</a></p>`;
    page(req, res, t(req.locale, 'registerTitle'), body);
  });

  app.post('/register', async (req, res, next) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const displayName = String(req.body.display_name || '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        setFlash(res, t(req.locale, 'invalidEmail'));
        return res.redirect('/register');
      }
      if (password.length < 10) {
        setFlash(res, t(req.locale, 'weakPassword'));
        return res.redirect('/register');
      }
      if (req.body.ack_privacy !== '1') {
        setFlash(res, t(req.locale, 'privacyRequired'));
        return res.redirect('/register');
      }
      const existing = await query(`SELECT id FROM users WHERE email = :email`, { email });
      if (existing[0]) {
        setFlash(res, t(req.locale, 'emailTaken'));
        return res.redirect('/register');
      }
      const result = await query(
        `INSERT INTO users (email, password_hash, display_name, locale, created_at)
         VALUES (:email, :hash, :name, :locale, :created)`,
        { email, hash: hashPassword(password), name: displayName, locale: req.locale, created: nowSql() }
      );
      const user = { id: result.insertId, email };
      await persistConsentRecord(
        config,
        mailer,
        {
          recordType: 'registration',
          userId: user.id,
          userName: displayName,
          userEmail: email,
          privacyNoticeVersion: config.legal.privacyNoticeVersion,
          privacyNoticeDate: config.legal.privacyNoticeDate,
          consentVersion: config.legal.consentVersion,
          acknowledgedPrivacy: true,
          consentScreening: false,
          consentPublication: false,
          consentTraining: false,
          consentRecheck: false,
          consentDeposit: false,
          coauthorsAgreed: false,
          locale: req.locale,
        },
        { driveArchive }
      );
      await sendVerification(user, req.locale);
      setFlash(res, t(req.locale, 'verifySent', { email, from: config.mail.from }));
      res.redirect('/login');
    } catch (err) {
      next(err);
    }
  });

  app.get('/login', (req, res) => {
    const csrf = req.session ? req.session.csrf_token : '';
    const body = `
      <h1>${escapeHtml(t(req.locale, 'loginTitle'))}</h1>
      <form class="stack" method="post" action="/login">
        <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">
        <div class="field"><label for="email">${escapeHtml(t(req.locale, 'email'))}</label><input id="email" type="email" name="email" autocomplete="username" required></div>
        <div class="field"><label for="password">${escapeHtml(t(req.locale, 'password'))}</label><input id="password" type="password" name="password" autocomplete="current-password" required></div>
        <button class="primary" type="submit">${escapeHtml(t(req.locale, 'navLogin'))}</button>
      </form>
      <p><a href="/register">${escapeHtml(t(req.locale, 'needAccount'))}</a></p>`;
    page(req, res, t(req.locale, 'loginTitle'), body);
  });

  app.post('/login', async (req, res, next) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const rows = await query(`SELECT * FROM users WHERE email = :email AND deleted_at IS NULL`, { email });
      const user = rows[0];
      if (!user || !verifyPassword(password, user.password_hash)) {
        setFlash(res, t(req.locale, 'loginFailed'));
        return res.redirect('/login');
      }
      const token = randomToken();
      const csrf = randomToken();
      await query(
        `INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at, created_at)
         VALUES (:user, :hash, :csrf, :expires, :created)`,
        { user: user.id, hash: sha256(token), csrf, expires: addHoursSql(24 * 14), created: nowSql() }
      );
      res.cookie('repo_session', token, cookieOptions(config));
      res.redirect('/account');
    } catch (err) {
      next(err);
    }
  });

  app.post('/logout', async (req, res, next) => {
    try {
      if (req.session && !requireCsrf(req, res)) return;
      if (req.cookies.repo_session) {
        await query(`DELETE FROM sessions WHERE token_hash = :hash`, { hash: sha256(req.cookies.repo_session) });
      }
      res.clearCookie('repo_session');
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  app.get('/verify', async (req, res, next) => {
    try {
      const token = String(req.query.token || '');
      const rows = await query(
        `SELECT * FROM email_tokens WHERE token_hash = :hash AND purpose = 'verify' AND used_at IS NULL AND expires_at > :now`,
        { hash: sha256(token), now: nowSql() }
      );
      if (!rows[0]) {
        return page(req, res, t(req.locale, 'verifyTitle'), `<h1>${escapeHtml(t(req.locale, 'verifyFail'))}</h1>`);
      }
      await query(`UPDATE users SET email_verified_at = :now WHERE id = :id`, { now: nowSql(), id: rows[0].user_id });
      await query(`UPDATE email_tokens SET used_at = :now WHERE id = :id`, { now: nowSql(), id: rows[0].id });
      page(req, res, t(req.locale, 'verifyTitle'), `<h1>${escapeHtml(t(req.locale, 'verifyOk'))}</h1>`);
    } catch (err) {
      next(err);
    }
  });

  app.get('/account', async (req, res, next) => {
    try {
      if (!requireUser(req, res)) return;
      const papers = await query(
        `SELECT * FROM papers WHERE submitter_id = :id AND deleted_at IS NULL ORDER BY created_at DESC`,
        { id: req.user.id }
      );
      const items = papers.length
        ? `<ul class="paper-list">${papers
            .map(
              (paper) => `<li class="paper-row">
            <h3><a href="/account/papers/${paper.id}">${escapeHtml(paper.title)}</a></h3>
            <p class="meta">${escapeHtml(statusLabel(req.locale, paper.status))}</p>
          </li>`
            )
            .join('')}</ul>`
        : `<p>${escapeHtml(t(req.locale, 'noPapers'))}</p>`;
      const verifyNote = req.user.email_verified_at ? '' : `<p class="flash">${escapeHtml(t(req.locale, 'needVerify'))}</p>`;
      const body = `
        <h1>${escapeHtml(t(req.locale, 'accountTitle'))}</h1>
        ${verifyNote}
        <p><a href="/authors/${req.user.id}">${escapeHtml(t(req.locale, 'publicProfile'))}</a></p>
        <div class="actions">
          <a class="button" href="/submit">${escapeHtml(t(req.locale, 'submitPaper'))}</a>
          <a class="button secondary" href="/submit/import">${escapeHtml(t(req.locale, 'importFromLink'))}</a>
          <a class="button secondary" href="/account/profile">${escapeHtml(t(req.locale, 'accountProfile'))}</a>
          <a class="button secondary" href="/account/delete">${escapeHtml(t(req.locale, 'accountDelete'))}</a>
        </div>
        <h2>${escapeHtml(t(req.locale, 'accountPapers'))}</h2>
        ${items}`;
      page(req, res, t(req.locale, 'accountTitle'), body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/account/profile', (req, res) => {
    if (!requireUser(req, res)) return;
    const body = `
      <h1>${escapeHtml(t(req.locale, 'profileTitle'))}</h1>
      <form class="stack" method="post" action="/account/profile">
        <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
        <div class="field"><label for="display_name">${escapeHtml(t(req.locale, 'displayName'))}</label><input id="display_name" name="display_name" value="${escapeHtml(req.user.display_name)}" required></div>
        <div class="field"><label for="mtmt_id">${escapeHtml(t(req.locale, 'mtmtId'))}</label><input id="mtmt_id" name="mtmt_id" value="${escapeHtml(req.user.mtmt_id)}"></div>
        <div class="field"><label for="mtmt_url">${escapeHtml(t(req.locale, 'mtmtUrl'))}</label><input id="mtmt_url" name="mtmt_url" value="${escapeHtml(req.user.mtmt_url)}"></div>
        <div class="field"><label for="orcid">${escapeHtml(t(req.locale, 'orcid'))}</label><input id="orcid" name="orcid" value="${escapeHtml(req.user.orcid)}"></div>
        <div class="field"><label for="affiliation">${escapeHtml(t(req.locale, 'affiliation'))}</label><input id="affiliation" name="affiliation" value="${escapeHtml(req.user.affiliation)}"></div>
        <label class="check"><input type="checkbox" name="show_email_public" value="1" ${req.user.show_email_public ? 'checked' : ''}> ${escapeHtml(t(req.locale, 'showEmail'))}</label>
        <button class="primary" type="submit">${escapeHtml(t(req.locale, 'saveProfile'))}</button>
      </form>`;
    page(req, res, t(req.locale, 'profileTitle'), body);
  });

  app.post('/account/profile', async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      await query(
        `UPDATE users SET display_name = :name, mtmt_id = :mtmt, mtmt_url = :url, orcid = :orcid,
         affiliation = :affiliation, show_email_public = :show WHERE id = :id`,
        {
          name: String(req.body.display_name || '').trim(),
          mtmt: String(req.body.mtmt_id || '').trim(),
          url: String(req.body.mtmt_url || '').trim(),
          orcid: String(req.body.orcid || '').trim(),
          affiliation: String(req.body.affiliation || '').trim(),
          show: req.body.show_email_public ? 1 : 0,
          id: req.user.id,
        }
      );
      setFlash(res, t(req.locale, 'profileSaved'));
      res.redirect('/account/profile');
    } catch (err) {
      next(err);
    }
  });

  app.get('/submit', (req, res) => {
    if (!req.user) {
      return page(req, res, t(req.locale, 'submitTitle'), `<h1>${escapeHtml(t(req.locale, 'needLogin'))}</h1>`);
    }
    if (!req.user.email_verified_at) {
      return page(req, res, t(req.locale, 'submitTitle'), `<h1>${escapeHtml(t(req.locale, 'needVerify'))}</h1>`);
    }
    const body = `
      <h1>${escapeHtml(t(req.locale, 'submitTitle'))}</h1>
      ${analysisVisibilityNotice(req.locale, 'submit')}
      <p><a href="/submit/import">${escapeHtml(t(req.locale, 'importFromLink'))}</a></p>
      <p><a href="/privacy">${escapeHtml(t(req.locale, 'readPrivacy'))}</a> · <a href="/consent">${escapeHtml(t(req.locale, 'readConsent'))}</a></p>
      <form class="stack section-form" method="post" action="/submit" enctype="multipart/form-data">
        <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
        <fieldset>
          <legend>${escapeHtml(t(req.locale, 'sectionDetails'))}</legend>
          <div class="field"><label for="title">${escapeHtml(t(req.locale, 'paperTitle'))}</label><input id="title" name="title" required></div>
          <div class="field"><label for="abstract">${escapeHtml(t(req.locale, 'paperAbstract'))}</label><textarea id="abstract" name="abstract" required></textarea></div>
          <div class="field"><label for="authors">${escapeHtml(t(req.locale, 'paperAuthors'))}</label><input id="authors" name="authors" required></div>
          <div class="field"><label for="keywords">${escapeHtml(t(req.locale, 'paperKeywords'))}</label><input id="keywords" name="keywords"></div>
          <div class="field"><label for="academic_field">${escapeHtml(t(req.locale, 'paperField'))}</label><input id="academic_field" name="academic_field"></div>
          <div class="field"><label for="paper_language">${escapeHtml(t(req.locale, 'paperLanguage'))}</label><input id="paper_language" name="paper_language"></div>
          <div class="field"><label for="publication_year">${escapeHtml(t(req.locale, 'paperYear'))}</label><input id="publication_year" name="publication_year"></div>
          ${doiDeclarationFields(req.locale)}
          <div class="field"><label for="source_url">${escapeHtml(t(req.locale, 'paperSourceUrl'))}</label><input id="source_url" name="source_url" inputmode="url"></div>
          <div class="field"><label for="source_citation">${escapeHtml(t(req.locale, 'paperSourceCitation'))}</label><textarea id="source_citation" name="source_citation"></textarea></div>
          <div class="field"><label for="references_text">${escapeHtml(t(req.locale, 'paperReferences'))}</label><textarea id="references_text" name="references_text"></textarea></div>
        </fieldset>
        <fieldset>
          <legend>${escapeHtml(t(req.locale, 'sectionFile'))}</legend>
          <div class="field"><label for="paper">${escapeHtml(t(req.locale, 'paperFile'))}</label><input id="paper" type="file" name="paper" accept="application/pdf" required></div>
        </fieldset>
        <fieldset>
          <legend>${escapeHtml(t(req.locale, 'sectionConsent'))}</legend>
          <label class="check"><input type="checkbox" name="ack_privacy" value="1" required> ${escapeHtml(t(req.locale, 'privacyAck'))}</label>
          <label class="check"><input type="checkbox" name="consent_screening" value="1" required> ${escapeHtml(t(req.locale, 'consentScreening'))}</label>
          <label class="check"><input type="checkbox" name="consent_publication" value="1" required> ${escapeHtml(t(req.locale, 'consentPublication'))}</label>
          <label class="check"><input type="checkbox" name="consent_training" value="1" required> ${escapeHtml(t(req.locale, 'consentTraining'))}</label>
          <label class="check"><input type="checkbox" name="consent_recheck" value="1" required> ${escapeHtml(t(req.locale, 'consentRecheck'))}</label>
          <label class="check"><input type="checkbox" name="consent_deposit" value="1" required> ${escapeHtml(t(req.locale, 'consentDeposit'))}</label>
          <label class="check"><input type="checkbox" name="coauthors_agreed" value="1" required> ${escapeHtml(t(req.locale, 'coauthorsAck'))}</label>
          <p>${escapeHtml(t(req.locale, 'licenseNote'))}</p>
        </fieldset>
        <fieldset>
          <legend>${escapeHtml(t(req.locale, 'openalexSection'))}</legend>
          <p class="hint">${escapeHtml(t(req.locale, 'consentOpenalexOptional'))}</p>
          <label class="check"><input type="checkbox" name="consent_openalex" value="1"> ${escapeHtml(t(req.locale, 'consentOpenalex'))}</label>
        </fieldset>
        <button class="primary" type="submit">${escapeHtml(t(req.locale, 'submitAction'))}</button>
      </form>`;
    page(req, res, t(req.locale, 'submitTitle'), body);
  });

  app.post('/submit', upload.single('paper'), async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      if (!req.user.email_verified_at) {
        setFlash(res, t(req.locale, 'needVerify'));
        return res.redirect('/submit');
      }
      const consents = ['ack_privacy', 'consent_screening', 'consent_publication', 'consent_training', 'consent_recheck', 'consent_deposit', 'coauthors_agreed'];
      if (consents.some((key) => req.body[key] !== '1')) {
        setFlash(res, t(req.locale, 'consentRequired'));
        return res.redirect('/submit');
      }
      if (!req.file || !isPdf(req.file.buffer)) {
        setFlash(res, t(req.locale, 'fileRequired'));
        return res.redirect('/submit');
      }
      const sourceUrlField = readSourceUrlField(req.body.source_url);
      if (!sourceUrlField.ok) {
        setFlash(res, t(req.locale, 'invalidSourceUrl'));
        return res.redirect('/submit');
      }
      const doiDeclaration = readDoiDeclaration(req.body, req.locale);
      if (!doiDeclaration.ok) {
        setFlash(res, t(req.locale, doiDeclaration.error));
        return res.redirect('/submit');
      }
      const authors = parseAuthors(req.body.authors);
      const openalex = declarationRecord(req.locale, req.body.consent_openalex === '1');
      const storageKey = await storage.put('new_submissions', req.file.originalname || 'paper.pdf', req.file.buffer);
      const result = await query(
        `INSERT INTO papers
          (public_id, submitter_id, title, abstract, keywords, academic_field, paper_language, doi, publication_year, source_url, source_citation, authors_json,
           references_text, status, storage_folder, storage_key, original_filename, mime_type, file_sha256,
           openalex_declaration, openalex_declaration_at, openalex_declaration_version, openalex_declaration_text,
           doi_declaration, zenodo_consent, zenodo_consent_at, zenodo_consent_version, zenodo_consent_text, zenodo_status, created_at, updated_at)
         VALUES
          (:public_id, :submitter, :title, :abstract, :keywords, :field, :language, :doi, :year, :source_url, :source_citation, :authors,
           :refs, 'submitted', 'new_submissions', :storage_key, :filename, 'application/pdf', :sha,
           :openalex, :openalex_at, :openalex_version, :openalex_text,
           :doi_declaration, :zenodo_consent, :zenodo_consent_at, :zenodo_consent_version, :zenodo_consent_text, :zenodo_status, :now, :now)`,
        {
          public_id: publicId(),
          submitter: req.user.id,
          title: String(req.body.title || '').trim(),
          abstract: String(req.body.abstract || '').trim(),
          keywords: String(req.body.keywords || '').trim(),
          field: String(req.body.academic_field || '').trim(),
          language: String(req.body.paper_language || '').trim(),
          doi: doiDeclaration.doi,
          year: String(req.body.publication_year || '').trim(),
          source_url: sourceUrlField.url || null,
          source_citation: storedSourceCitation(req.body.source_citation),
          authors: JSON.stringify(authors),
          refs: String(req.body.references_text || '').trim(),
          storage_key: storageKey,
          filename: req.file.originalname || 'paper.pdf',
          sha: crypto.createHash('sha256').update(req.file.buffer).digest('hex'),
          openalex: openalex.accepted ? 1 : 0,
          openalex_at: openalex.accepted ? nowSql() : null,
          openalex_version: openalex.accepted ? openalex.version : '',
          openalex_text: openalex.accepted ? openalex.text : null,
          doi_declaration: doiDeclaration.choice,
          zenodo_consent: doiDeclaration.zenodoConsent ? 1 : 0,
          zenodo_consent_at: doiDeclaration.zenodoConsent ? nowSql() : null,
          zenodo_consent_version: doiDeclaration.zenodoVersion,
          zenodo_consent_text: doiDeclaration.zenodoText || null,
          zenodo_status: doiDeclaration.zenodoConsent ? 'pending' : '',
          now: nowSql(),
        }
      );
      const paperPublic = await query(`SELECT public_id, title FROM papers WHERE id = :id`, { id: result.insertId });
      await persistConsentRecord(
        config,
        mailer,
        {
          recordType: 'submission',
          userId: req.user.id,
          userName: req.user.display_name,
          userEmail: req.user.email,
          paperId: result.insertId,
          paperTitle: paperPublic[0].title,
          paperPublicId: paperPublic[0].public_id,
          privacyNoticeVersion: config.legal.privacyNoticeVersion,
          privacyNoticeDate: config.legal.privacyNoticeDate,
          consentVersion: config.legal.consentVersion,
          acknowledgedPrivacy: true,
          consentScreening: true,
          consentPublication: true,
          consentTraining: true,
          consentRecheck: true,
          consentDeposit: true,
          doiDeclaration: doiDeclaration.choice,
          declaredDoi: doiDeclaration.doi,
          consentZenodo: doiDeclaration.zenodoConsent,
          zenodoDeclarationVersion: doiDeclaration.zenodoVersion,
          zenodoDeclarationText: doiDeclaration.zenodoText,
          consentOpenalex: openalex.accepted,
          openalexDeclarationVersion: openalex.accepted ? openalex.version : '',
          openalexDeclarationText: openalex.accepted ? openalex.text : '',
          coauthorsAgreed: true,
          locale: req.locale,
        },
        { driveArchive }
      );
      await query(
        `INSERT INTO screening_jobs (paper_id, status, disagreement_threshold, score_combination, created_at)
         VALUES (:paper, 'queued', :threshold, :combination, :created)`,
        {
          paper: result.insertId,
          threshold: config.disagreementThreshold,
          combination: config.scoreCombination || '',
          created: nowSql(),
        }
      );
      await audit(`user:${req.user.id}`, 'submit', { paperId: result.insertId });
      setFlash(res, t(req.locale, 'submittedOk'));
      res.redirect('/account');
    } catch (err) {
      next(err);
    }
  });

  function importErrorMessage(locale, err) {
    if (err instanceof SafeFetchError && ['blocked_protocol', 'blocked_address', 'blocked_credentials', 'invalid_url'].includes(err.code)) {
      return t(locale, 'importBlocked');
    }
    return t(locale, 'importFailed');
  }

  function requireVerifiedAuthor(req, res) {
    if (!requireUser(req, res)) return false;
    if (!req.user.email_verified_at) {
      setFlash(res, t(req.locale, 'needVerify'));
      res.redirect('/account');
      return false;
    }
    return true;
  }

  app.get('/submit/import', (req, res) => {
    if (!req.user) {
      return page(req, res, t(req.locale, 'importTitle'), `<h1>${escapeHtml(t(req.locale, 'needLogin'))}</h1>`);
    }
    if (!req.user.email_verified_at) {
      return page(req, res, t(req.locale, 'importTitle'), `<h1>${escapeHtml(t(req.locale, 'needVerify'))}</h1>`);
    }
    const body = `
      <h1>${escapeHtml(t(req.locale, 'importTitle'))}</h1>
      ${analysisVisibilityNotice(req.locale, 'submit')}
      <p>${escapeHtml(t(req.locale, 'importLead'))}</p>
      <form class="stack" method="post" action="/submit/import">
        <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
        <div class="field"><label for="source_url">${escapeHtml(t(req.locale, 'importUrl'))}</label><input id="source_url" name="source_url" required></div>
        <button class="primary" type="submit">${escapeHtml(t(req.locale, 'importAction'))}</button>
      </form>`;
    page(req, res, t(req.locale, 'importTitle'), body);
  });

  app.post('/submit/import', async (req, res, next) => {
    try {
      if (!requireVerifiedAuthor(req, res) || !requireCsrf(req, res)) return;
      let discovered;
      try {
        discovered = await discoverPublications(req.body.source_url, fetcher);
      } catch (err) {
        setFlash(res, importErrorMessage(req.locale, err));
        return res.redirect('/submit/import');
      }
      if (!discovered.candidates.length) {
        setFlash(res, t(req.locale, 'importFailed'));
        return res.redirect('/submit/import');
      }
      const sessionId = publicId();
      await query(
        `INSERT INTO import_sessions (public_id, user_id, source_url, kind, candidates_json, created_at)
         VALUES (:id, :user, :url, :kind, :candidates, :created)`,
        {
          id: sessionId,
          user: req.user.id,
          url: discovered.sourceUrl,
          kind: discovered.kind,
          candidates: JSON.stringify(discovered.candidates),
          created: nowSql(),
        }
      );
      res.redirect(`/submit/import/${sessionId}`);
    } catch (err) {
      next(err);
    }
  });

  app.get('/submit/import/:id', async (req, res, next) => {
    try {
      if (!requireVerifiedAuthor(req, res)) return;
      const rows = await query(`SELECT * FROM import_sessions WHERE public_id = :id AND user_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const session = rows[0];
      if (!session) return res.status(404).send(t(req.locale, 'notFound'));
      const candidates = Array.isArray(session.candidates_json)
        ? session.candidates_json
        : JSON.parse(session.candidates_json || '[]');
      const metadataOnly = candidates.some(
        (candidate) => candidate.metadataOnly || candidate.blockedSource || !candidate.pdfUrl
      );
      const items = candidates
        .map((candidate, index) => {
          const authors = (candidate.authors || []).join(', ');
          const pdfNote =
            candidate.pdfUrl && !candidate.blockedSource
              ? t(req.locale, 'importPdfReady')
              : t(req.locale, 'importPdfMissing');
          const sourceUrl = safeHttpUrl(candidate.sourceUrl || candidate.landingUrl);
          const sourceLink = sourceUrl
            ? `<p class="meta">${escapeHtml(t(req.locale, 'sourceLink'))}: ${anchor(sourceUrl, sourceUrl, { appUrl: config.appUrl })}</p>`
            : '';
          const citation = candidate.sourceCitation
            ? `<p class="meta">${escapeHtml(t(req.locale, 'exactCitation'))}: ${escapeHtml(candidate.sourceCitation)}</p>`
            : '';
          return `<li class="paper-row">
            <label class="check"><input type="checkbox" name="selected" value="${index}" checked> ${escapeHtml(candidate.title || candidate.landingUrl || '')}</label>
            <p class="meta">${escapeHtml(authors)}${candidate.year ? ` · ${escapeHtml(candidate.year)}` : ''}${candidate.doi ? ` · ${escapeHtml(candidate.doi)}` : ''}</p>
            ${sourceLink}
            ${citation}
            <p class="meta">${escapeHtml(pdfNote)}</p>
          </li>`;
        })
        .join('');
      const body = `
        <h1>${escapeHtml(t(req.locale, 'importChoose'))}</h1>
        ${analysisVisibilityNotice(req.locale, 'submit')}
        ${metadataOnly ? `<aside class="notice" role="note"><p>${escapeHtml(t(req.locale, 'importMetadataOnly'))}</p></aside>` : ''}
        <p class="meta">${escapeHtml(session.source_url)}</p>
        <form class="stack" method="post" action="/submit/import/${escapeHtml(session.public_id)}">
          <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
          <ul class="paper-list">${items}</ul>
          <button class="primary" type="submit">${escapeHtml(t(req.locale, 'importSaveDrafts'))}</button>
        </form>`;
      page(req, res, t(req.locale, 'importTitle'), body);
    } catch (err) {
      next(err);
    }
  });

  app.post('/submit/import/:id', async (req, res, next) => {
    try {
      if (!requireVerifiedAuthor(req, res) || !requireCsrf(req, res)) return;
      const rows = await query(`SELECT * FROM import_sessions WHERE public_id = :id AND user_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const session = rows[0];
      if (!session) return res.status(404).send(t(req.locale, 'notFound'));
      const candidates = Array.isArray(session.candidates_json)
        ? session.candidates_json
        : JSON.parse(session.candidates_json || '[]');
      const selectedRaw = req.body.selected;
      const selected = (Array.isArray(selectedRaw) ? selectedRaw : selectedRaw ? [selectedRaw] : [])
        .map((value) => Number(value))
        .filter((index) => Number.isInteger(index) && candidates[index]);
      if (!selected.length) {
        setFlash(res, t(req.locale, 'importNoneSelected'));
        return res.redirect(`/submit/import/${session.public_id}`);
      }
      let savedWithoutPdf = false;
      for (const index of selected) {
        const materialized = await materializeCandidate(fetcher, candidates[index]);
        const candidate = materialized.candidate;
        let storageKey = '';
        let filename = '';
        let sha = '';
        if (materialized.pdf) {
          storageKey = await storage.put('new_submissions', materialized.pdf.filename, materialized.pdf.buffer);
          filename = materialized.pdf.filename;
          sha = crypto.createHash('sha256').update(materialized.pdf.buffer).digest('hex');
        } else {
          savedWithoutPdf = true;
        }
        await query(
          `INSERT INTO papers
            (public_id, submitter_id, title, abstract, keywords, academic_field, paper_language, doi, publication_year, source_url, source_citation, authors_json,
             references_text, status, storage_folder, storage_key, original_filename, mime_type, file_sha256, created_at, updated_at)
           VALUES
            (:public_id, :submitter, :title, :abstract, :keywords, '', '', :doi, :year, :source_url, :source_citation, :authors,
             '', 'draft', 'new_submissions', :storage_key, :filename, 'application/pdf', :sha, :now, :now)`,
          {
            public_id: publicId(),
            submitter: req.user.id,
            title: candidate.title || t(req.locale, 'importTitle'),
            abstract: candidate.abstract || '',
            keywords: candidate.keywords || '',
            doi: candidate.doi || '',
            year: candidate.year || '',
            source_url: storedSourceUrl(candidate.sourceUrl || candidate.landingUrl),
            source_citation: storedSourceCitation(candidate.sourceCitation),
            authors: JSON.stringify(candidate.authors && candidate.authors.length ? candidate.authors : [req.user.display_name]),
            storage_key: storageKey,
            filename,
            sha,
            now: nowSql(),
          }
        );
      }
      setFlash(
        res,
        savedWithoutPdf ? `${t(req.locale, 'importDraftsSaved')} ${t(req.locale, 'importMetadataOnly')}` : t(req.locale, 'importDraftsSaved')
      );
      res.redirect('/account');
    } catch (err) {
      next(err);
    }
  });

  app.post('/account/papers/:id/draft', upload.single('paper'), async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      const rows = await query(`SELECT * FROM papers WHERE id = :id AND submitter_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const paper = rows[0];
      if (!paper || paper.status !== 'draft') return res.status(400).send('invalid');
      let storageKey = paper.storage_key;
      let filename = paper.original_filename;
      let sha = paper.file_sha256;
      const sourceUrlField = readSourceUrlField(req.body.source_url);
      if (!sourceUrlField.ok) {
        setFlash(res, t(req.locale, 'invalidSourceUrl'));
        return res.redirect(`/account/papers/${paper.id}`);
      }
      if (req.file) {
        if (!isPdf(req.file.buffer)) {
          setFlash(res, t(req.locale, 'fileRequired'));
          return res.redirect(`/account/papers/${paper.id}`);
        }
        if (paper.storage_key) await storage.remove(paper.storage_folder, paper.storage_key);
        storageKey = await storage.put('new_submissions', req.file.originalname || 'paper.pdf', req.file.buffer);
        filename = req.file.originalname || 'paper.pdf';
        sha = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      }
      await query(
        `UPDATE papers SET title = :title, abstract = :abstract, keywords = :keywords, academic_field = :field,
         paper_language = :language, doi = :doi, publication_year = :year, source_url = :source_url, source_citation = :source_citation,
         authors_json = :authors, references_text = :refs,
         storage_key = :storage_key, original_filename = :filename, file_sha256 = :sha, updated_at = :now
         WHERE id = :id`,
        {
          title: String(req.body.title || '').trim(),
          abstract: String(req.body.abstract || '').trim(),
          keywords: String(req.body.keywords || '').trim(),
          field: String(req.body.academic_field || '').trim(),
          language: String(req.body.paper_language || '').trim(),
          doi: String(req.body.doi || '').trim(),
          year: String(req.body.publication_year || '').trim(),
          source_url: sourceUrlField.url || null,
          source_citation: storedSourceCitation(req.body.source_citation),
          authors: JSON.stringify(parseAuthors(req.body.authors)),
          refs: String(req.body.references_text || '').trim(),
          storage_key: storageKey,
          filename,
          sha,
          now: nowSql(),
          id: paper.id,
        }
      );
      setFlash(res, t(req.locale, 'draftSaved'));
      res.redirect(`/account/papers/${paper.id}`);
    } catch (err) {
      next(err);
    }
  });

  app.post('/account/papers/:id/submit-draft', async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      const consents = ['ack_privacy', 'consent_screening', 'consent_publication', 'consent_training', 'consent_recheck', 'consent_deposit', 'coauthors_agreed'];
      if (consents.some((key) => req.body[key] !== '1')) {
        setFlash(res, t(req.locale, 'consentRequired'));
        return res.redirect(`/account/papers/${req.params.id}`);
      }
      const rows = await query(`SELECT * FROM papers WHERE id = :id AND submitter_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const paper = rows[0];
      if (!paper || paper.status !== 'draft') return res.status(400).send('invalid');
      if (!paper.storage_key) {
        setFlash(res, t(req.locale, 'fileRequired'));
        return res.redirect(`/account/papers/${paper.id}`);
      }
      const doiDeclaration = readDoiDeclaration(
        { ...req.body, doi: req.body.doi || paper.doi },
        req.locale
      );
      if (!doiDeclaration.ok) {
        setFlash(res, t(req.locale, doiDeclaration.error));
        return res.redirect(`/account/papers/${paper.id}`);
      }
      const openalex = declarationRecord(req.locale, req.body.consent_openalex === '1');
      await persistConsentRecord(
        config,
        mailer,
        {
          recordType: 'submission',
          userId: req.user.id,
          userName: req.user.display_name,
          userEmail: req.user.email,
          paperId: paper.id,
          paperTitle: paper.title,
          paperPublicId: paper.public_id,
          privacyNoticeVersion: config.legal.privacyNoticeVersion,
          privacyNoticeDate: config.legal.privacyNoticeDate,
          consentVersion: config.legal.consentVersion,
          acknowledgedPrivacy: true,
          consentScreening: true,
          consentPublication: true,
          consentTraining: true,
          consentRecheck: true,
          consentDeposit: true,
          doiDeclaration: doiDeclaration.choice,
          declaredDoi: doiDeclaration.doi,
          consentZenodo: doiDeclaration.zenodoConsent,
          zenodoDeclarationVersion: doiDeclaration.zenodoVersion,
          zenodoDeclarationText: doiDeclaration.zenodoText,
          consentOpenalex: openalex.accepted,
          openalexDeclarationVersion: openalex.accepted ? openalex.version : '',
          openalexDeclarationText: openalex.accepted ? openalex.text : '',
          coauthorsAgreed: true,
          locale: req.locale,
        },
        { driveArchive }
      );
      await query(
        `UPDATE papers SET status = 'submitted', doi = :doi, doi_declaration = :doi_declaration,
         zenodo_consent = :zenodo_consent, zenodo_consent_at = :zenodo_consent_at,
         zenodo_consent_version = :zenodo_consent_version, zenodo_consent_text = :zenodo_consent_text,
         zenodo_status = :zenodo_status, openalex_declaration = :openalex, openalex_declaration_at = :openalex_at,
         openalex_declaration_version = :openalex_version, openalex_declaration_text = :openalex_text, updated_at = :now WHERE id = :id`,
        {
          now: nowSql(),
          id: paper.id,
          doi: doiDeclaration.doi,
          doi_declaration: doiDeclaration.choice,
          zenodo_consent: doiDeclaration.zenodoConsent ? 1 : 0,
          zenodo_consent_at: doiDeclaration.zenodoConsent ? nowSql() : null,
          zenodo_consent_version: doiDeclaration.zenodoVersion,
          zenodo_consent_text: doiDeclaration.zenodoText || null,
          zenodo_status: doiDeclaration.zenodoConsent ? 'pending' : '',
          openalex: openalex.accepted ? 1 : 0,
          openalex_at: openalex.accepted ? nowSql() : null,
          openalex_version: openalex.accepted ? openalex.version : '',
          openalex_text: openalex.accepted ? openalex.text : null,
        }
      );
      await query(
        `INSERT INTO screening_jobs (paper_id, status, disagreement_threshold, score_combination, created_at)
         VALUES (:paper, 'queued', :threshold, :combination, :created)`,
        {
          paper: paper.id,
          threshold: config.disagreementThreshold,
          combination: config.scoreCombination || '',
          created: nowSql(),
        }
      );
      await audit(`user:${req.user.id}`, 'submit', { paperId: paper.id, fromDraft: true });
      setFlash(res, t(req.locale, 'submittedOk'));
      res.redirect('/account');
    } catch (err) {
      next(err);
    }
  });

  app.get('/account/papers/:id', async (req, res, next) => {
    try {
      if (!requireUser(req, res)) return;
      const rows = await query(`SELECT * FROM papers WHERE id = :id AND submitter_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const paper = rows[0];
      if (!paper || paper.deleted_at) return res.status(404).send(t(req.locale, 'notFound'));
      const result = await loadResult(paper.id);
      const recheckRows = await query(
        `SELECT outcome_json, completed_at FROM rechecks WHERE paper_id = :id AND completed_at IS NOT NULL ORDER BY id DESC LIMIT 1`,
        { id: paper.id }
      );
      const latestRecheck = recheckRows[0]
        ? typeof recheckRows[0].outcome_json === 'string'
          ? JSON.parse(recheckRows[0].outcome_json || '{}')
          : recheckRows[0].outcome_json || {}
        : null;
      const jobRows = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id ORDER BY id DESC`, { id: paper.id });
      const job = jobRows[0];
      const runs = job
        ? await query(
            `SELECT model_name, citation_accuracy, originality, methodology, findings_json
             FROM screening_model_runs WHERE job_id = :id ORDER BY id`,
            { id: job.id }
          )
        : [];
      const unpublished = !['published', 'withdrawn'].includes(paper.status);
      const authorsValue = authorList(paper).join(', ');
      const draftForm =
        paper.status === 'draft'
          ? `<h2>${escapeHtml(t(req.locale, 'draftEditTitle'))}</h2>
            <form class="stack section-form" method="post" action="/account/papers/${paper.id}/draft" enctype="multipart/form-data">
              <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
              <fieldset>
                <legend>${escapeHtml(t(req.locale, 'sectionDetails'))}</legend>
                <div class="field"><label for="title">${escapeHtml(t(req.locale, 'paperTitle'))}</label><input id="title" name="title" value="${escapeHtml(paper.title)}" required></div>
                <div class="field"><label for="abstract">${escapeHtml(t(req.locale, 'paperAbstract'))}</label><textarea id="abstract" name="abstract" required>${escapeHtml(paper.abstract)}</textarea></div>
                <div class="field"><label for="authors">${escapeHtml(t(req.locale, 'paperAuthors'))}</label><input id="authors" name="authors" value="${escapeHtml(authorsValue)}" required></div>
                <div class="field"><label for="keywords">${escapeHtml(t(req.locale, 'paperKeywords'))}</label><input id="keywords" name="keywords" value="${escapeHtml(paper.keywords)}"></div>
                <div class="field"><label for="academic_field">${escapeHtml(t(req.locale, 'paperField'))}</label><input id="academic_field" name="academic_field" value="${escapeHtml(paper.academic_field)}"></div>
                <div class="field"><label for="paper_language">${escapeHtml(t(req.locale, 'paperLanguage'))}</label><input id="paper_language" name="paper_language" value="${escapeHtml(paper.paper_language)}"></div>
                <div class="field"><label for="publication_year">${escapeHtml(t(req.locale, 'paperYear'))}</label><input id="publication_year" name="publication_year" value="${escapeHtml(paper.publication_year || '')}"></div>
                <div class="field"><label for="draft-doi">${escapeHtml(t(req.locale, 'paperDoi'))}</label><input id="draft-doi" name="doi" value="${escapeHtml(paper.doi)}"></div>
                <div class="field"><label for="source_url">${escapeHtml(t(req.locale, 'paperSourceUrl'))}</label><input id="source_url" name="source_url" inputmode="url" value="${escapeHtml(paper.source_url || '')}"></div>
                <div class="field"><label for="source_citation">${escapeHtml(t(req.locale, 'paperSourceCitation'))}</label><textarea id="source_citation" name="source_citation">${escapeHtml(paper.source_citation || '')}</textarea></div>
                <div class="field"><label for="references_text">${escapeHtml(t(req.locale, 'paperReferences'))}</label><textarea id="references_text" name="references_text">${escapeHtml(paper.references_text)}</textarea></div>
              </fieldset>
              <fieldset>
                <legend>${escapeHtml(t(req.locale, 'sectionFile'))}</legend>
                <p class="hint">${escapeHtml(paper.storage_key ? t(req.locale, 'draftPdfKeep') : t(req.locale, 'importMetadataOnly'))}</p>
                <div class="field"><label for="paper">${escapeHtml(t(req.locale, 'paperFile'))}</label><input id="paper" type="file" name="paper" accept="application/pdf"></div>
              </fieldset>
              <button class="primary" type="submit">${escapeHtml(t(req.locale, 'draftSave'))}</button>
            </form>
            ${analysisVisibilityNotice(req.locale, 'submit')}
            <form class="stack section-form" method="post" action="/account/papers/${paper.id}/submit-draft">
              <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
              ${doiDeclarationFields(req.locale, { doi: paper.doi || '', fieldId: 'submit-doi' })}
              <fieldset>
                <legend>${escapeHtml(t(req.locale, 'sectionConsent'))}</legend>
                <p><a href="/privacy">${escapeHtml(t(req.locale, 'readPrivacy'))}</a> · <a href="/consent">${escapeHtml(t(req.locale, 'readConsent'))}</a></p>
                <label class="check"><input type="checkbox" name="ack_privacy" value="1" required> ${escapeHtml(t(req.locale, 'privacyAck'))}</label>
                <label class="check"><input type="checkbox" name="consent_screening" value="1" required> ${escapeHtml(t(req.locale, 'consentScreening'))}</label>
                <label class="check"><input type="checkbox" name="consent_publication" value="1" required> ${escapeHtml(t(req.locale, 'consentPublication'))}</label>
                <label class="check"><input type="checkbox" name="consent_training" value="1" required> ${escapeHtml(t(req.locale, 'consentTraining'))}</label>
                <label class="check"><input type="checkbox" name="consent_recheck" value="1" required> ${escapeHtml(t(req.locale, 'consentRecheck'))}</label>
                <label class="check"><input type="checkbox" name="consent_deposit" value="1" required> ${escapeHtml(t(req.locale, 'consentDeposit'))}</label>
                <label class="check"><input type="checkbox" name="coauthors_agreed" value="1" required> ${escapeHtml(t(req.locale, 'coauthorsAck'))}</label>
                <p>${escapeHtml(t(req.locale, 'licenseNote'))}</p>
              </fieldset>
              <fieldset>
                <legend>${escapeHtml(t(req.locale, 'openalexSection'))}</legend>
                <p class="hint">${escapeHtml(t(req.locale, 'consentOpenalexOptional'))}</p>
                <label class="check"><input type="checkbox" name="consent_openalex" value="1"> ${escapeHtml(t(req.locale, 'consentOpenalex'))}</label>
              </fieldset>
              <button class="primary" type="submit">${escapeHtml(t(req.locale, 'draftSubmit'))}</button>
            </form>`
          : '';
      const body = `
        <article>
          <h1>${escapeHtml(paper.title)}</h1>
          <p>${escapeHtml(t(req.locale, 'status'))}: ${escapeHtml(statusLabel(req.locale, paper.status))}</p>
          ${
            paper.source_url || paper.source_citation
              ? `<dl class="meta-list">
            ${sourceLinkHtml(req.locale, paper.source_url)}
            ${
              paper.source_citation
                ? `<div><dt>${escapeHtml(t(req.locale, 'exactCitation'))}</dt><dd>${escapeHtml(paper.source_citation)}</dd></div>`
                : ''
            }
          </dl>`
              : ''
          }
          ${draftForm}
          ${
            paper.status === 'draft'
              ? ''
              : `<h2>${escapeHtml(t(req.locale, paper.status === 'published' ? 'reviewTitlePublished' : 'reviewTitle'))}</h2>
          ${
            paper.status === 'published'
              ? `<p class="meta">${escapeHtml(t(req.locale, 'reviewPublishedNote'))}</p>`
              : ''
          }
          ${scoreTable(req.locale, result)}
          <h2>${escapeHtml(t(req.locale, 'modelRuns'))}</h2>
          <ul>${runs.map((run) => `<li>${escapeHtml(run.model_name)}: ${escapeHtml(run.citation_accuracy)} / ${escapeHtml(run.originality)} / ${escapeHtml(run.methodology)}</li>`).join('')}</ul>
          ${detailedAnalysis(req.locale, runs, citationCheckerFromResult(result) || citationCheckerFromRuns(runs))}
          ${
            latestRecheck
              ? `<section class="author-analysis">
            <h2>${escapeHtml(t(req.locale, 'recheckFindingsTitle'))}</h2>
            <p>${escapeHtml(latestRecheck.summary || '')}</p>
            ${
              latestRecheck.paper && latestRecheck.paper.paperflags
                ? `<p>${escapeHtml(t(req.locale, 'paperflagsPaper'))}: ${escapeHtml(
                    latestRecheck.paper.paperflags.status || latestRecheck.paper.paperflags.publicationAction || ''
                  )}</p>`
                : ''
            }
            ${
              Array.isArray(latestRecheck.cited_works_paperflags) && latestRecheck.cited_works_paperflags.length
                ? `<ul>${latestRecheck.cited_works_paperflags
                    .map(
                      (item) =>
                        `<li>${escapeHtml(item.doi || '')}: ${escapeHtml(item.status || item.publicationAction || '')}</li>`
                    )
                    .join('')}</ul>`
                : ''
            }
          </section>`
              : ''
          }`
          }
          ${
            paper.status === 'awaiting_author'
              ? `<form class="stack" method="post" action="/account/papers/${paper.id}/publish">
                  <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
                  <p>${escapeHtml(t(req.locale, 'publishWarning'))}</p>
                  <button class="primary" type="submit">${escapeHtml(t(req.locale, 'confirmPublish'))}</button>
                </form>`
              : ''
          }
          ${
            unpublished
              ? `<form method="post" action="/account/papers/${paper.id}/delete">
                  <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
                  <button class="primary" type="submit">${escapeHtml(t(req.locale, 'deleteUnpublished'))}</button>
                </form>`
              : ''
          }
          ${
            paper.status === 'published'
              ? `<section>
                  <h2>${escapeHtml(t(req.locale, 'openalexSection'))}</h2>
                  <p>${escapeHtml(paper.openalex_declaration ? t(req.locale, 'consentOpenalex') : t(req.locale, 'consentOpenalexOptional'))}</p>
                  <form method="post" action="/account/papers/${paper.id}/openalex">
                    <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
                    <input type="hidden" name="consent_openalex" value="${paper.openalex_declaration ? '0' : '1'}">
                    <button class="primary" type="submit">${escapeHtml(
                      t(req.locale, paper.openalex_declaration ? 'openalexToggleOff' : 'openalexToggleOn')
                    )}</button>
                  </form>
                </section>
                <section>
                  <h2>${escapeHtml(t(req.locale, paper.analysis_public ? 'hideAnalysis' : 'publishAnalysis'))}</h2>
                  <p><a href="/account/papers/${paper.id}/analysis-public?action=${paper.analysis_public ? 'hide' : 'publish'}">${escapeHtml(
                    t(req.locale, paper.analysis_public ? 'hideAnalysis' : 'publishAnalysis')
                  )}</a></p>
                </section>
                <form method="post" action="/account/papers/${paper.id}/withdraw">
                  <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
                  <button class="primary" type="submit">${escapeHtml(t(req.locale, 'withdrawPaper'))}</button>
                </form>`
              : ''
          }
        </article>`;
      page(req, res, paper.title, body);
    } catch (err) {
      next(err);
    }
  });

  app.post('/account/papers/:id/publish', async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      const rows = await query(`SELECT * FROM papers WHERE id = :id AND submitter_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const paper = rows[0];
      if (!paper || paper.status !== 'awaiting_author') return res.status(400).send('invalid');
      await storage.move(paper.storage_folder, 'published', paper.storage_key);
      await query(
        `UPDATE papers SET status = 'published', storage_folder = 'published', published_at = :now, updated_at = :now WHERE id = :id`,
        { now: nowSql(), id: paper.id }
      );
      await query(`UPDATE screening_results SET is_public = 1 WHERE paper_id = :id`, { id: paper.id });
      await query(
        `INSERT INTO rechecks (paper_id, due_at, created_at) VALUES (:paper, :due, :created)`,
        { paper: paper.id, due: addMonthsSql(config.recheckIntervalMonths), created: nowSql() }
      );
      let published = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
      if (published && published.doi_declaration === 'no_doi' && published.zenodo_consent) {
        const minted = await mintDoiForPaper(config, storage, published, zenodoOptions);
        published = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
        if (minted && minted.failed) {
          await audit('system', 'zenodo_mint_failed', { paperId: paper.id, error: minted.error });
        } else if (minted && minted.minted) {
          await audit('system', 'zenodo_minted', { paperId: paper.id, doi: minted.doi, recordId: minted.recordId });
        }
      }
      if (published && published.openalex_declaration) {
        await storeOpenAlexMatch(fetcher, config, published);
        const refreshed = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
        await upsertPublishedRecord(config, refreshed);
      }
      setFlash(
        res,
        published && published.zenodo_status === 'failed' ? t(req.locale, 'zenodoMintFailed') : t(req.locale, 'publishedOk')
      );
      res.redirect(`/papers/${paper.public_id}`);
    } catch (err) {
      next(err);
    }
  });

  async function purgeScreeningData(paperId) {
    const jobs = await query(`SELECT id FROM screening_jobs WHERE paper_id = :id`, { id: paperId });
    for (const job of jobs) {
      await query(`DELETE FROM screening_model_runs WHERE job_id = :id`, { id: job.id });
    }
    await query(`DELETE FROM screening_results WHERE paper_id = :id`, { id: paperId });
    await query(`DELETE FROM screening_jobs WHERE paper_id = :id`, { id: paperId });
    await query(`DELETE FROM rechecks WHERE paper_id = :id`, { id: paperId });
    await query(
      `UPDATE consent_records SET paper_id = NULL, paper_closed_at = :now WHERE paper_id = :id`,
      { id: paperId, now: nowSql() }
    );
  }

  async function removePaperRecord(paper) {
    if (paper.storage_key) {
      await storage.remove(paper.storage_folder, paper.storage_key);
    }
    await purgeScreeningData(paper.id);
    await query(`DELETE FROM papers WHERE id = :id`, { id: paper.id });
  }

  async function withdrawPaper(paper) {
    await query(
      `INSERT INTO withdrawal_notices
        (paper_public_id, title, author_names, withdrawn_at, zenodo_deposition_id, zenodo_record_id, zenodo_doi)
       VALUES (:public_id, :title, :authors, :withdrawn, :deposition, :record, :doi)
       ON DUPLICATE KEY UPDATE title = VALUES(title), zenodo_deposition_id = VALUES(zenodo_deposition_id),
         zenodo_record_id = VALUES(zenodo_record_id), zenodo_doi = VALUES(zenodo_doi)`,
      {
        public_id: paper.public_id,
        title: paper.title,
        authors: authorList(paper).join(', '),
        withdrawn: nowSql(),
        deposition: paper.zenodo_deposition_id || '',
        record: paper.zenodo_record_id || '',
        doi: paper.zenodo_doi || paper.doi || '',
      }
    );
    const notices = await query(`SELECT * FROM withdrawal_notices WHERE paper_public_id = :id`, { id: paper.public_id });
    await notifyWithdrawal(config, paper, notices[0], zenodoOptions);
    await removePaperRecord(paper);
  }

  app.post('/account/papers/:id/withdraw', async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      const rows = await query(`SELECT * FROM papers WHERE id = :id AND submitter_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const paper = rows[0];
      if (!paper || paper.status !== 'published') return res.status(400).send('invalid');
      await withdrawPaper(paper);
      setFlash(res, t(req.locale, 'withdrawnOk'));
      res.redirect(`/withdrawn/${paper.public_id}`);
    } catch (err) {
      next(err);
    }
  });

  app.post('/account/papers/:id/delete', async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      const rows = await query(`SELECT * FROM papers WHERE id = :id AND submitter_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const paper = rows[0];
      if (!paper || ['published', 'withdrawn'].includes(paper.status)) return res.status(400).send('invalid');
      await removePaperRecord(paper);
      setFlash(res, t(req.locale, 'deletedOk'));
      res.redirect('/account');
    } catch (err) {
      next(err);
    }
  });

  app.get('/account/delete', (req, res) => {
    if (!requireUser(req, res)) return;
    const body = `
      <h1>${escapeHtml(t(req.locale, 'deleteAccountTitle'))}</h1>
      <p>${escapeHtml(t(req.locale, 'deleteAccountLead'))}</p>
      <form class="stack" method="post" action="/account/delete">
        <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
        <label class="check"><input type="radio" name="published_choice" value="keep" required> ${escapeHtml(t(req.locale, 'keepPublished'))}</label>
        <label class="check"><input type="radio" name="published_choice" value="withdraw" required> ${escapeHtml(t(req.locale, 'withdrawPublished'))}</label>
        <button class="primary" type="submit">${escapeHtml(t(req.locale, 'deleteAccountAction'))}</button>
      </form>`;
    page(req, res, t(req.locale, 'deleteAccountTitle'), body);
  });

  app.post('/account/delete', async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      const choice = req.body.published_choice;
      if (choice !== 'keep' && choice !== 'withdraw') {
        setFlash(res, t(req.locale, 'needPublishedChoice'));
        return res.redirect('/account/delete');
      }
      const papers = await query(`SELECT * FROM papers WHERE submitter_id = :id AND deleted_at IS NULL`, { id: req.user.id });
      for (const paper of papers) {
        if (paper.status === 'published') {
          if (choice === 'withdraw') await withdrawPaper(paper);
        } else if (paper.status !== 'withdrawn') {
          await removePaperRecord(paper);
        }
      }
      await query(`DELETE FROM sessions WHERE user_id = :id`, { id: req.user.id });
      await query(`DELETE FROM email_tokens WHERE user_id = :id`, { id: req.user.id });
      if (config.previewMode) {
        await query(`DELETE FROM preview_emails WHERE to_email = :email`, { email: req.user.email });
      }
      await query(
        `UPDATE users SET email = :email, password_hash = 'deleted', display_name = '', mtmt_id = '', mtmt_url = '',
         orcid = '', affiliation = '', show_email_public = 0, email_verified_at = NULL, deleted_at = :now WHERE id = :id`,
        { email: `deleted-${req.user.id}@invalid.local`, now: nowSql(), id: req.user.id }
      );
      res.clearCookie('repo_session');
      setFlash(res, t(req.locale, 'accountDeleted'));
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  app.get('/preview/mailbox', async (req, res, next) => {
    try {
      if (!config.previewMode) return res.status(404).send(t(req.locale, 'notFound'));
      const emails = await query(`SELECT * FROM preview_emails ORDER BY id DESC LIMIT 50`);
      const items = emails
        .map(
          (email) => `<article class="paper-row">
            <h2>${escapeHtml(email.subject)}</h2>
            <p class="meta">${escapeHtml(email.to_email)} · ${escapeHtml(String(email.created_at))}</p>
            <pre>${escapeHtml(email.body_text)}</pre>
          </article>`
        )
        .join('');
      const body = `
        <h1>${escapeHtml(t(req.locale, 'mailboxTitle'))}</h1>
        <p>${escapeHtml(t(req.locale, 'mailboxLead', { from: config.mail.from }))}</p>
        ${items || `<p>${escapeHtml(t(req.locale, 'noMail'))}</p>`}`;
      page(req, res, t(req.locale, 'mailboxTitle'), body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/operator', async (req, res, next) => {
    try {
      if (!requireOperatorAuth(req, res)) return;
      const papers = await query(`SELECT * FROM papers WHERE status = 'referred_to_owner'`);
      const zenodoFailed = await query(
        `SELECT id, public_id, title, zenodo_status, zenodo_error, zenodo_attempts, zenodo_updated_at
         FROM papers WHERE zenodo_status = 'failed' ORDER BY zenodo_updated_at DESC`
      );
      const notifyFailed = await query(
        `SELECT n.* FROM repository_notifications n
         INNER JOIN (
           SELECT paper_public_id, repository, MAX(id) AS max_id
           FROM repository_notifications WHERE action = 'withdraw'
           GROUP BY paper_public_id, repository
         ) latest ON latest.max_id = n.id
         WHERE n.status = 'failed'
         ORDER BY n.id DESC`
      );
      const body = `
        <h1>${escapeHtml(t(req.locale, 'operatorTitle'))}</h1>
        <p>${escapeHtml(t(req.locale, 'operatorLead'))}</p>
        ${papers
          .map(
            (paper) => `<form class="stack" method="post" action="/operator/papers/${paper.id}?token=${escapeHtml(req.query.token || '')}">
              <h2>${escapeHtml(paper.title)}</h2>
              <label>${escapeHtml(t(req.locale, 'scoreCitation'))}<input name="citation_accuracy" type="number" min="1" max="10" step="0.1" required></label>
              <label>${escapeHtml(t(req.locale, 'scoreOriginality'))}<input name="originality" type="number" min="1" max="10" step="0.1" required></label>
              <label>${escapeHtml(t(req.locale, 'scoreMethodology'))}<input name="methodology" type="number" min="1" max="10" step="0.1" required></label>
              <button class="primary" type="submit">${escapeHtml(t(req.locale, 'operatorResolve'))}</button>
            </form>`
          )
          .join('')}
        <h2>${escapeHtml(t(req.locale, 'operatorZenodoTitle'))}</h2>
        ${
          zenodoFailed.length
            ? `<ul>${zenodoFailed
                .map(
                  (paper) =>
                    `<li>${escapeHtml(paper.public_id)} · ${escapeHtml(paper.title)} · ${escapeHtml(paper.zenodo_error || '')} · ${escapeHtml(String(paper.zenodo_attempts))}</li>`
                )
                .join('')}</ul>`
            : `<p>${escapeHtml(t(req.locale, 'operatorZenodoTitle'))}: 0</p>`
        }
        <h2>${escapeHtml(t(req.locale, 'operatorNotifyTitle'))}</h2>
        ${
          notifyFailed.length
            ? `<ul>${notifyFailed
                .map(
                  (row) =>
                    `<li>${escapeHtml(row.paper_public_id)} · ${escapeHtml(row.repository)} · ${escapeHtml(row.status)}</li>`
                )
                .join('')}</ul>`
            : `<p>${escapeHtml(t(req.locale, 'operatorNotifyTitle'))}: 0</p>`
        }`;
      page(req, res, t(req.locale, 'operatorTitle'), body);
    } catch (err) {
      next(err);
    }
  });

  app.post('/operator/papers/:id', express.urlencoded({ extended: false }), async (req, res, next) => {
    try {
      if (!requireOperatorAuth(req, res)) return;
      const papers = await query(`SELECT * FROM papers WHERE id = :id`, { id: req.params.id });
      const paper = papers[0];
      if (!paper || paper.status !== 'referred_to_owner') return res.status(400).send('invalid');
      const citation = assertScore(req.body.citation_accuracy, 'citation_accuracy');
      const originality = assertScore(req.body.originality, 'originality');
      const methodology = assertScore(req.body.methodology, 'methodology');
      const jobs = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id ORDER BY id DESC`, { id: paper.id });
      const job = jobs[0];
      await query(
        `INSERT INTO screening_results
          (paper_id, job_id, citation_accuracy, originality, methodology, overall, findings_json, is_public, created_at)
         VALUES (:paper, :job, :citation, :originality, :methodology, :overall, :findings, 0, :created)`,
        {
          paper: paper.id,
          job: job.id,
          citation,
          originality,
          methodology,
          overall: Math.round(((citation + originality + methodology) / 3) * 100) / 100,
          findings: JSON.stringify({ owner_review: true, note: 'Resolved by the project owner' }),
          created: nowSql(),
        }
      );
      await storage.move(paper.storage_folder, 'awaiting_confirmation', paper.storage_key);
      await query(
        `UPDATE papers SET status = 'awaiting_author', storage_folder = 'awaiting_confirmation', updated_at = :now WHERE id = :id`,
        { now: nowSql(), id: paper.id }
      );
      res.redirect(`/operator?token=${encodeURIComponent(req.query.token || '')}`);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/screening/repository-status', async (req, res, next) => {
    try {
      if (!requireScreeningAuth(req, res)) return;
      const zenodoFailed = await query(
        `SELECT id, public_id, title, zenodo_status, zenodo_error, zenodo_attempts, zenodo_deposition_id, zenodo_record_id
         FROM papers WHERE zenodo_status IN ('failed', 'pending', 'publishing') ORDER BY id`
      );
      const notifyFailed = await query(
        `SELECT n.* FROM repository_notifications n
         INNER JOIN (
           SELECT paper_public_id, repository, MAX(id) AS max_id
           FROM repository_notifications WHERE action = 'withdraw'
           GROUP BY paper_public_id, repository
         ) latest ON latest.max_id = n.id
         WHERE n.status = 'failed'`
      );
      res.json({ zenodo: zenodoFailed, notifications: notifyFailed });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/screening/jobs', async (req, res, next) => {
    try {
      if (!requireScreeningAuth(req, res)) return;
      const jobs = await query(
        `SELECT j.*, p.public_id, p.title, p.status AS paper_status, p.references_text
         FROM screening_jobs j JOIN papers p ON p.id = j.paper_id
         WHERE j.status IN ('queued', 'screening', 'awaiting_third_model', 'awaiting_configuration')
         ORDER BY j.id`
      );
      res.json({ jobs, threshold: config.disagreementThreshold, combination: config.scoreCombination });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/screening/jobs/:id', async (req, res, next) => {
    try {
      if (!requireScreeningAuth(req, res)) return;
      const jobs = await query(`SELECT * FROM screening_jobs WHERE id = :id`, { id: req.params.id });
      if (!jobs[0]) return res.status(404).json({ error: 'not_found' });
      const papers = await query(`SELECT id, public_id, title, abstract, authors_json, references_text, doi, status, deleted_at FROM papers WHERE id = :id`, {
        id: jobs[0].paper_id,
      });
      if (!papers[0] || papers[0].deleted_at || ['deleted', 'withdrawn'].includes(papers[0].status)) {
        return res.status(404).json({ error: 'not_found' });
      }
      const runs = await query(`SELECT * FROM screening_model_runs WHERE job_id = :id`, { id: jobs[0].id });
      res.json({ job: jobs[0], paper: papers[0], runs });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/screening/jobs/:id/file', async (req, res, next) => {
    try {
      if (!requireScreeningAuth(req, res)) return;
      const jobs = await query(`SELECT * FROM screening_jobs WHERE id = :id`, { id: req.params.id });
      if (!jobs[0]) return res.status(404).json({ error: 'not_found' });
      const papers = await query(`SELECT * FROM papers WHERE id = :id`, { id: jobs[0].paper_id });
      const paper = papers[0];
      if (!paper || paper.deleted_at || ['deleted', 'withdrawn'].includes(paper.status) || !paper.storage_key) {
        return res.status(404).json({ error: 'not_found' });
      }
      const buffer = await storage.get(paper.storage_folder, paper.storage_key);
      res.setHeader('Content-Type', 'application/pdf');
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/screening/jobs/:id/models', async (req, res, next) => {
    try {
      if (!requireScreeningAuth(req, res)) return;
      const jobs = await query(`SELECT * FROM screening_jobs WHERE id = :id`, { id: req.params.id });
      const job = jobs[0];
      if (!job) return res.status(404).json({ error: 'not_found' });
      const papers = await query(`SELECT * FROM papers WHERE id = :id`, { id: job.paper_id });
      const paper = papers[0];
      if (!paper || paper.deleted_at || ['deleted', 'withdrawn'].includes(paper.status)) {
        return res.status(409).json({ error: 'paper_unavailable' });
      }
      const citation = assertScore(req.body.citation_accuracy, 'citation_accuracy');
      const originality = assertScore(req.body.originality, 'originality');
      const methodology = assertScore(req.body.methodology, 'methodology');
      const jobStillThere = await query(`SELECT id FROM screening_jobs WHERE id = :id`, { id: job.id });
      if (!jobStillThere[0]) return res.status(409).json({ error: 'paper_unavailable' });
      await query(
        `INSERT INTO screening_model_runs
          (job_id, model_name, model_channel, citation_accuracy, originality, methodology, findings_json, created_at)
         VALUES (:job, :name, :channel, :citation, :originality, :methodology, :findings, :created)`,
        {
          job: job.id,
          name: String(req.body.model_name || 'unnamed-model'),
          channel: String(req.body.model_channel || 'direct'),
          citation,
          originality,
          methodology,
          findings: JSON.stringify(req.body.findings || {}),
          created: nowSql(),
        }
      );
      const stillThere = await query(`SELECT id, status, deleted_at FROM papers WHERE id = :id`, { id: paper.id });
      if (!stillThere[0] || stillThere[0].deleted_at || ['deleted', 'withdrawn'].includes(stillThere[0].status)) {
        await query(`DELETE FROM screening_model_runs WHERE job_id = :id`, { id: job.id });
        return res.status(409).json({ error: 'paper_unavailable' });
      }
      await query(`UPDATE screening_jobs SET status = 'screening' WHERE id = :id`, { id: job.id });
      await query(`UPDATE papers SET status = 'screening', updated_at = :now WHERE id = :id`, { now: nowSql(), id: paper.id });
      const updatedJobs = await query(`SELECT * FROM screening_jobs WHERE id = :id`, { id: job.id });
      if (!updatedJobs[0]) return res.status(409).json({ error: 'paper_unavailable' });
      await finalizeScreening(updatedJobs[0], paper);
      const after = await query(`SELECT * FROM screening_jobs WHERE id = :id`, { id: job.id });
      res.json({ ok: true, job: after[0] });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/screening/rechecks', async (req, res, next) => {
    try {
      if (!requireScreeningAuth(req, res)) return;
      const rows = await query(
        `SELECT r.*, p.public_id, p.title FROM rechecks r JOIN papers p ON p.id = r.paper_id
         WHERE r.completed_at IS NULL AND r.due_at <= :now AND p.status = 'published'`,
        { now: nowSql() }
      );
      res.json({ rechecks: rows });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/screening/rechecks/:id', async (req, res, next) => {
    try {
      if (!requireScreeningAuth(req, res)) return;
      const rows = await query(`SELECT * FROM rechecks WHERE id = :id`, { id: req.params.id });
      const recheck = rows[0];
      if (!recheck) return res.status(404).json({ error: 'not_found' });
      const recheckPapers = await query(`SELECT id, status, deleted_at FROM papers WHERE id = :id`, { id: recheck.paper_id });
      if (!recheckPapers[0] || recheckPapers[0].deleted_at || recheckPapers[0].status !== 'published') {
        return res.status(409).json({ error: 'paper_unavailable' });
      }
      await query(`UPDATE rechecks SET completed_at = :now, outcome_json = :outcome, notified_at = :now WHERE id = :id`, {
        now: nowSql(),
        outcome: JSON.stringify(req.body || {}),
        id: recheck.id,
      });
      await query(
        `INSERT INTO rechecks (paper_id, due_at, created_at) VALUES (:paper, :due, :created)`,
        { paper: recheck.paper_id, due: addMonthsSql(config.recheckIntervalMonths), created: nowSql() }
      );
      const papers = await query(`SELECT * FROM papers WHERE id = :id`, { id: recheck.paper_id });
      const paper = papers[0];
      if (paper && paper.submitter_id) {
        const users = await query(`SELECT email FROM users WHERE id = :id AND deleted_at IS NULL`, { id: paper.submitter_id });
        if (users[0]) {
          const outcome = req.body || {};
          const summary = outcome.summary ? `\n${outcome.summary}\n` : '';
          const flags = Array.isArray(outcome.flags) && outcome.flags.length ? `\nFlags: ${outcome.flags.join(', ')}\n` : '';
          await mailer.send({
            to: users[0].email,
            subject: 'repozitorium.hu recheck / újraellenőrzés',
            text: `The three-month recheck for "${paper.title}" is complete.${summary}${flags}A(z) "${paper.title}" háromhavi újraellenőrzése elkészült.\n`,
          });
        }
      }
      if (paper && paper.openalex_declaration) {
        await storeOpenAlexMatch(fetcher, config, paper);
        const refreshed = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
        if (refreshed) await upsertPublishedRecord(config, refreshed);
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  async function sendOai(req, res, next) {
    try {
      const payload = req.method === 'POST' ? req.body : req.query;
      const xml = await handleOai(config, payload);
      res.setHeader('Content-Type', 'text/xml; charset=utf-8');
      res.send(xml);
    } catch (err) {
      next(err);
    }
  }

  app.get('/oai', sendOai);
  app.post('/oai', sendOai);

  app.get('/account/papers/:id/analysis-public', async (req, res, next) => {
    try {
      if (!requireUser(req, res)) return;
      const rows = await query(`SELECT * FROM papers WHERE id = :id AND submitter_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const paper = rows[0];
      if (!paper || paper.status !== 'published') return res.status(404).send(t(req.locale, 'notFound'));
      const action = req.query.action === 'hide' ? 'hide' : 'publish';
      const body = `
        <h1>${escapeHtml(t(req.locale, action === 'hide' ? 'hideAnalysisConfirmTitle' : 'publishAnalysisConfirmTitle'))}</h1>
        <p>${escapeHtml(t(req.locale, action === 'hide' ? 'hideAnalysisConfirm' : 'publishAnalysisConfirm'))}</p>
        <form class="stack" method="post" action="/account/papers/${paper.id}/analysis-public">
          <input type="hidden" name="_csrf" value="${escapeHtml(req.session.csrf_token)}">
          <input type="hidden" name="analysis_public" value="${action === 'hide' ? '0' : '1'}">
          <button class="primary" type="submit">${escapeHtml(
            t(req.locale, action === 'hide' ? 'confirmHideAnalysis' : 'confirmPublishAnalysis')
          )}</button>
          <p><a href="/account/papers/${paper.id}">${escapeHtml(t(req.locale, 'cancel'))}</a></p>
        </form>`;
      page(req, res, t(req.locale, action === 'hide' ? 'hideAnalysisConfirmTitle' : 'publishAnalysisConfirmTitle'), body);
    } catch (err) {
      next(err);
    }
  });

  app.post('/account/papers/:id/analysis-public', async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      const rows = await query(`SELECT * FROM papers WHERE id = :id AND submitter_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const paper = rows[0];
      if (!paper || paper.status !== 'published') return res.status(404).send(t(req.locale, 'notFound'));
      const makePublic = req.body.analysis_public === '1';
      await query(
        `UPDATE papers SET analysis_public = :flag, analysis_public_at = :at, updated_at = :now WHERE id = :id`,
        { flag: makePublic ? 1 : 0, at: makePublic ? nowSql() : null, now: nowSql(), id: paper.id }
      );
      await audit(`user:${req.user.id}`, makePublic ? 'analysis_public' : 'analysis_hidden', { paperId: paper.id });
      setFlash(res, t(req.locale, makePublic ? 'analysisPublishedOk' : 'analysisHiddenOk'));
      res.redirect(`/account/papers/${paper.id}`);
    } catch (err) {
      next(err);
    }
  });

  app.post('/account/papers/:id/openalex', async (req, res, next) => {
    try {
      if (!requireUser(req, res) || !requireCsrf(req, res)) return;
      const rows = await query(`SELECT * FROM papers WHERE id = :id AND submitter_id = :user`, {
        id: req.params.id,
        user: req.user.id,
      });
      const paper = rows[0];
      if (!paper || paper.deleted_at) return res.status(404).send(t(req.locale, 'notFound'));
      const openalex = declarationRecord(req.locale, req.body.consent_openalex === '1');
      await query(
        `UPDATE papers SET openalex_declaration = :flag, openalex_declaration_at = :at,
         openalex_declaration_version = :version, openalex_declaration_text = :text, updated_at = :now WHERE id = :id`,
        {
          flag: openalex.accepted ? 1 : 0,
          at: openalex.accepted ? nowSql() : null,
          version: openalex.accepted ? openalex.version : '',
          text: openalex.accepted ? openalex.text : null,
          now: nowSql(),
          id: paper.id,
        }
      );
      await persistConsentRecord(
        config,
        mailer,
        {
          recordType: 'openalex',
          userId: req.user.id,
          userName: req.user.display_name,
          userEmail: req.user.email,
          paperId: paper.id,
          paperTitle: paper.title,
          paperPublicId: paper.public_id,
          privacyNoticeVersion: config.legal.privacyNoticeVersion,
          privacyNoticeDate: config.legal.privacyNoticeDate,
          consentVersion: openalex.version,
          acknowledgedPrivacy: true,
          consentScreening: false,
          consentPublication: false,
          consentTraining: false,
          consentRecheck: false,
          consentDeposit: false,
          consentOpenalex: openalex.accepted,
          openalexDeclarationVersion: openalex.version,
          openalexDeclarationText: openalex.text,
          coauthorsAgreed: false,
          locale: req.locale,
        },
        { driveArchive }
      );
      const refreshed = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
      if (refreshed.status === 'published') {
        if (openalex.accepted) {
          await storeOpenAlexMatch(fetcher, config, refreshed);
          const matched = (await query(`SELECT * FROM papers WHERE id = :id`, { id: paper.id }))[0];
          await upsertPublishedRecord(config, matched);
        } else {
          await markDeletedIfPresent(paper.public_id);
        }
      }
      await audit(`user:${req.user.id}`, openalex.accepted ? 'openalex_declaration' : 'openalex_withdrawn', {
        paperId: paper.id,
      });
      setFlash(res, t(req.locale, 'openalexSaved'));
      res.redirect(`/account/papers/${paper.id}`);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/screening/public-summaries', async (req, res, next) => {
    try {
      if (!requireScreeningAuth(req, res)) return;
      const paperId = req.query.paper_id ? String(req.query.paper_id) : '';
      const rows = paperId
        ? await query(
            `SELECT p.id, p.public_id, p.title, r.findings_json
             FROM papers p JOIN screening_results r ON r.paper_id = p.id
             WHERE p.public_id = :id OR p.id = :num`,
            { id: paperId, num: Number(paperId) || 0 }
          )
        : await query(
            `SELECT p.id, p.public_id, p.title, r.findings_json
             FROM papers p JOIN screening_results r ON r.paper_id = p.id
             WHERE p.deleted_at IS NULL`
          );
      res.json({
        papers: rows.map((row) => ({
          id: row.id,
          public_id: row.public_id,
          title: row.title,
          findings: parseFindings(row.findings_json),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/screening/public-summaries/:id', async (req, res, next) => {
    try {
      if (!requireScreeningAuth(req, res)) return;
      const rows = await query(`SELECT * FROM screening_results WHERE paper_id = :id`, { id: req.params.id });
      if (!rows[0]) return res.status(404).json({ error: 'not_found' });
      const findings = parseFindings(rows[0].findings_json);
      if (req.body.summary_hu) findings.summary_hu = String(req.body.summary_hu);
      if (req.body.summary_en) findings.summary_en = String(req.body.summary_en);
      await query(`UPDATE screening_results SET findings_json = :findings WHERE paper_id = :id`, {
        findings: JSON.stringify(findings),
        id: req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).send('error');
  });

  return { app, config, storage, mailer };
}

module.exports = { createApp };
