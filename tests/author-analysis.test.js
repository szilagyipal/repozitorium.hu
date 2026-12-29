'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { closePool, query } = require('../src/db');
const { minimalPdf } = require('../scripts/pdf');
const { loadConfig } = require('../src/config');
const { publicId, nowSql } = require('../src/crypto-util');

function cookieJar() {
  const cookies = new Map();
  return {
    store(res) {
      const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      for (const line of raw) {
        const [pair] = line.split(';');
        const eq = pair.indexOf('=');
        cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    },
    header() {
      return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
  };
}

const MARKERS = {
  summary: 'AUTHOR_ONLY_SUMMARY_MARKER_91c3',
  originality: 'AUTHOR_ONLY_ORIGINALITY_MARKER_91c3',
  methodology: 'AUTHOR_ONLY_METHODOLOGY_MARKER_91c3',
  concern: 'AUTHOR_ONLY_CONCERN_MARKER_91c3',
  modelNote: 'AUTHOR_ONLY_MODEL_NOTE_MARKER_91c3',
  checkerTitle: 'CITATION_CHECKER_TITLE_MARKER_91c3',
  checkerClaim: 'CITATION_CHECKER_CLAIM_MARKER_91c3',
  xss: '<script>alert("xss-91c3")</script>',
};

const CITATION_CHECKER = {
  status: 'ok',
  ran_at: '2026-12-28T11:00:00Z',
  summary: {
    references: { checked: 1, correct: 0, minor: 0, major: 1, skipped: 0 },
    claims: { checked: 1, supported: 0, inconclusive: 1, no_fulltext: 0 },
  },
  references: [
    {
      id: 'ref-1',
      title: 'CITATION_CHECKER_TITLE_MARKER_91c3',
      authors: 'Example Author',
      year: 2020,
      status: 'MAJOR_INCONSISTENCY',
      matched_source: 'crossref',
      discrepancies: ['title mismatch'],
      urls: ['https://example.invalid/ref-1'],
    },
  ],
  claims: [
    {
      ref_id: 'ref-1',
      claim: 'CITATION_CHECKER_CLAIM_MARKER_91c3',
      verdict: 'INCONCLUSIVE',
      rationale: 'No supporting passage was found.',
      evidence: ['A quoted sentence from the cited work.'],
    },
  ],
};

describe('author-only detailed screening analysis', () => {
  let server;
  let base;
  let config;

  before(async () => {
    process.env.PREVIEW_MODE = '1';
    process.env.STORAGE_DRIVER = 'local';
    process.env.DB_NAME = process.env.DB_NAME || 'repozitorium';
    config = loadConfig();
    const created = await createApp({ config });
    await new Promise((resolve) => {
      server = created.app.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address();
    base = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closePool();
  });

  async function request(jar, path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (jar) headers.cookie = jar.header();
    const res = await fetch(`${base}${path}`, { ...options, headers, redirect: 'manual' });
    if (jar) jar.store(res);
    return res;
  }

  async function registerAndLogin(prefix) {
    const jar = cookieJar();
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.invalid`;
    await request(jar, '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        display_name: prefix,
        email,
        password: 'long-enough-password',
        ack_privacy: '1',
      }),
    });
    const mail = await query(`SELECT * FROM preview_emails WHERE to_email = :email ORDER BY id DESC`, { email });
    const token = mail[0].body_text.match(/token=([a-f0-9]+)/)[1];
    await request(jar, `/verify?token=${token}`);
    await request(jar, '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password: 'long-enough-password' }),
    });
    return jar;
  }

  async function submitPaper(jar, title) {
    const submitHtml = await (await request(jar, '/submit')).text();
    const csrfToken = (submitHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const form = new FormData();
    form.set('_csrf', csrfToken);
    form.set('title', title);
    form.set('abstract', 'Author analysis test abstract.');
    form.set('authors', 'Elemző Szerző');
    form.set('keywords', 'elemzes');
    form.set('academic_field', 'Informatika');
    form.set('paper_language', 'hu');
    form.set('doi_choice', 'none');
    form.set('consent_zenodo', '1');
    form.set('references_text', 'Example cited work.');
    form.set('ack_privacy', '1');
    form.set('consent_screening', '1');
    form.set('consent_publication', '1');
    form.set('consent_training', '1');
    form.set('consent_recheck', '1');
    form.set('consent_deposit', '1');
    form.set('coauthors_agreed', '1');
    form.set('paper', new Blob([minimalPdf('analysis', 'test')], { type: 'application/pdf' }), 'analysis.pdf');
    const submit = await request(jar, '/submit', { method: 'POST', body: form });
    assert.equal(submit.status, 302);
    const papers = await query(`SELECT * FROM papers WHERE title = :title`, { title });
    assert.equal(papers.length, 1);
    return papers[0];
  }

  async function completeScreening(paper) {
    const jobs = await query(`SELECT * FROM screening_jobs WHERE paper_id = :id`, { id: paper.id });
    const job = jobs[0];
    const findings = {
      provider: 'test',
      model: 'model-a',
      summary: `${MARKERS.summary} ${MARKERS.xss}`,
      originality_note: MARKERS.originality,
      methodology_note: MARKERS.methodology,
      concerns: [MARKERS.concern],
      citations: [
        {
          n: 1,
          reference: 'Example cited work',
          doi: '10.0000/author.analysis',
          status: 'checked',
          reason: 'metadata matched',
          model_note: MARKERS.modelNote,
        },
      ],
      citation_checker: CITATION_CHECKER,
    };
    async function postModel(name) {
      const res = await fetch(`${base}/api/screening/jobs/${job.id}/models`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.screeningApiToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model_name: name,
          model_channel: 'direct',
          citation_accuracy: 8,
          originality: 7,
          methodology: 8,
          findings,
        }),
      });
      assert.equal(res.status, 200);
      return res.json();
    }
    await postModel('model-a');
    const afterTwo = await postModel('model-b');
    assert.equal(afterTwo.job.status, 'completed');
  }

  function assertAuthorSeesAnalysis(html, published) {
    if (published) {
      assert.match(html, /Vizsgálati eredmény/);
      assert.match(html, /A részletes elemzés alapértelmezés szerint csak a szerző számára látható/);
      assert.doesNotMatch(html, /Nem nyilvános vizsgálati eredmény/);
    } else {
      assert.match(html, /Nem nyilvános vizsgálati eredmény/);
    }
    assert.match(html, /Hivatkozási pontosság/);
    assert.match(html, /Eredetiség/);
    assert.match(html, /Módszertan/);
    assert.match(html, /Összesített pontszám/);
    assert.match(html, /model-a: 8/);
    assert.match(html, /Részletes elemzés \(csak a szerző számára látható\)/);
    assert.match(html, new RegExp(MARKERS.summary));
    assert.match(html, new RegExp(MARKERS.originality));
    assert.match(html, new RegExp(MARKERS.methodology));
    assert.match(html, new RegExp(MARKERS.concern));
    assert.match(html, new RegExp(MARKERS.modelNote));
    assert.match(html, /&lt;script&gt;alert\(&quot;xss-91c3&quot;\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>alert\("xss-91c3"\)<\/script>/);
    assert.match(html, /href="https:\/\/doi.org\/10.0000\/author.analysis"/);
    assert.match(html, /Antigravity hivatkozás-ellenőrzés/);
    assert.match(html, new RegExp(MARKERS.checkerTitle));
    assert.match(html, new RegExp(MARKERS.checkerClaim));
    assert.match(html, /jelentős eltérés/);
    assert.match(html, /nem egyértelmű/);
  }

  function assertPublicHidesAnalysis(html) {
    assert.match(html, /Hivatkozási pontosság|Citation accuracy/);
    assert.doesNotMatch(html, new RegExp(MARKERS.originality));
    assert.doesNotMatch(html, new RegExp(MARKERS.methodology));
    assert.doesNotMatch(html, new RegExp(MARKERS.concern));
    assert.doesNotMatch(html, new RegExp(MARKERS.modelNote));
    assert.doesNotMatch(html, /Részletes elemzés/);
    assert.doesNotMatch(html, /Detailed analysis/);
    assert.doesNotMatch(html, /<script>alert\("xss-91c3"\)<\/script>/);
    assert.doesNotMatch(html, /10.0000\/author.analysis/);
    assert.doesNotMatch(html, /findings_json/);
    assert.doesNotMatch(html, /citation_checker/);
    assert.doesNotMatch(html, /Antigravity hivatkozás-ellenőrzés/);
    assert.doesNotMatch(html, /Antigravity citation check/);
    assert.doesNotMatch(html, new RegExp(MARKERS.checkerTitle));
    assert.doesNotMatch(html, new RegExp(MARKERS.checkerClaim));
  }

  const PUBLIC_NOTICE_HU =
    'Az AI által készített részletes elemzés alapértelmezés szerint csak a szerző számára érhető el; a szerző dönthet úgy, hogy nyilvánossá teszi. A pontszámok nyilvánosak.';
  const PUBLIC_NOTICE_EN =
    'The detailed AI-generated analysis is available only to the author by default; the author may choose to make it public. The scores are public.';
  const SUBMIT_NOTICE_HU =
    'Az AI által készített részletes elemzés alapértelmezés szerint csak a szerző számára érhető el; a szerző a közzététel után dönthet úgy, hogy nyilvánossá teszi. A pontszámok a közzététel jóváhagyása után nyilvánosak lesznek.';
  const SUBMIT_NOTICE_EN =
    'The detailed AI-generated analysis will be available only to the author by default; after publication the author may choose to make it public. The scores will become public once you approve publication.';

  it('shows detailed analysis only to the author before and after publication', async () => {
    const author = await registerAndLogin('author-analysis');
    const paper = await submitPaper(author, `Szerzői elemzés ${Date.now()}`);
    await completeScreening(paper);

    const awaiting = await request(author, `/account/papers/${paper.id}`);
    assert.equal(awaiting.status, 200);
    const awaitingHtml = await awaiting.text();
    assertAuthorSeesAnalysis(awaitingHtml, false);

    const hidden = await request(null, `/papers/${paper.public_id}`);
    assert.equal(hidden.status, 404);

    const publishCsrf = (awaitingHtml.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    const publish = await request(author, `/account/papers/${paper.id}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: publishCsrf }),
    });
    assert.equal(publish.status, 302);

    const publishedAuthor = await request(author, `/account/papers/${paper.id}`);
    assert.equal(publishedAuthor.status, 200);
    assertAuthorSeesAnalysis(await publishedAuthor.text(), true);

    const authorEn = await request(author, `/account/papers/${paper.id}?lang=en`);
    assert.equal(authorEn.status, 200);
    const authorEnHtml = await authorEn.text();
    assert.match(authorEnHtml, /Antigravity citation check/);
    assert.match(authorEnHtml, /major inconsistency/);
    assert.match(authorEnHtml, /inconclusive/);
    assert.match(authorEnHtml, new RegExp(MARKERS.checkerTitle));

    const publicPage = await request(null, `/papers/${paper.public_id}`);
    assert.equal(publicPage.status, 200);
    const publicHtml = await publicPage.text();
    assertPublicHidesAnalysis(publicHtml);
    assert.match(publicHtml, /class="notice"/);
    assert.match(publicHtml, new RegExp(PUBLIC_NOTICE_HU.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const publicEn = await request(null, `/papers/${paper.public_id}?lang=en`);
    assert.equal(publicEn.status, 200);
    const publicEnHtml = await publicEn.text();
    assertPublicHidesAnalysis(publicEnHtml);
    assert.match(publicEnHtml, /class="notice"/);
    assert.match(publicEnHtml, new RegExp(PUBLIC_NOTICE_EN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const other = await registerAndLogin('other-analysis');
    const otherPublic = await request(other, `/papers/${paper.public_id}`);
    assert.equal(otherPublic.status, 200);
    assertPublicHidesAnalysis(await otherPublic.text());

    const stolen = await request(other, `/account/papers/${paper.id}`);
    assert.equal(stolen.status, 404);

    const anonymousAccount = await request(null, `/account/papers/${paper.id}`);
    assert.equal(anonymousAccount.status, 302);
    assert.equal(anonymousAccount.headers.get('location'), '/login');
  });

  it('shows the analysis-visibility notice on submit, import, and draft pages', async () => {
    const author = await registerAndLogin('notice-submit');

    const submitHu = await (await request(author, '/submit')).text();
    assert.match(submitHu, /class="notice"/);
    assert.match(submitHu, new RegExp(SUBMIT_NOTICE_HU.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const submitEn = await (await request(author, '/submit?lang=en')).text();
    assert.match(submitEn, /class="notice"/);
    assert.match(submitEn, new RegExp(SUBMIT_NOTICE_EN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const importHu = await (await request(author, '/submit/import?lang=hu')).text();
    assert.match(importHu, /class="notice"/);
    assert.match(importHu, new RegExp(SUBMIT_NOTICE_HU.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const importEn = await (await request(author, '/submit/import?lang=en')).text();
    assert.match(importEn, /class="notice"/);
    assert.match(importEn, new RegExp(SUBMIT_NOTICE_EN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const users = await query(`SELECT id FROM users WHERE display_name = :name ORDER BY id DESC`, {
      name: 'notice-submit',
    });
    await query(
      `INSERT INTO papers
        (public_id, submitter_id, title, abstract, keywords, academic_field, paper_language, doi, publication_year,
         source_url, source_citation, authors_json, references_text, status, storage_folder, storage_key,
         original_filename, mime_type, file_sha256, created_at, updated_at)
       VALUES
        (:public_id, :submitter, :title, :abstract, '', '', 'hu', '', '', '', '', :authors, '', 'draft',
         'new_submissions', '', '', '', '', :now, :now)`,
      {
        public_id: publicId(),
        submitter: users[0].id,
        title: `Piszkozat ${Date.now()}`,
        abstract: 'Draft abstract',
        authors: JSON.stringify(['Elemző Szerző']),
        now: nowSql(),
      }
    );
    const drafts = await query(`SELECT id FROM papers WHERE submitter_id = :id AND status = 'draft' ORDER BY id DESC`, {
      id: users[0].id,
    });
    const draftHu = await (await request(author, `/account/papers/${drafts[0].id}?lang=hu`)).text();
    assert.match(draftHu, /Piszkozat átnézése/);
    assert.match(draftHu, /class="notice"/);
    assert.match(draftHu, new RegExp(SUBMIT_NOTICE_HU.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const draftEn = await (await request(author, `/account/papers/${drafts[0].id}?lang=en`)).text();
    assert.match(draftEn, /Review draft/);
    assert.match(draftEn, /class="notice"/);
    assert.match(draftEn, new RegExp(SUBMIT_NOTICE_EN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });
});
