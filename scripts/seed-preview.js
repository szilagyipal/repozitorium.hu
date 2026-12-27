'use strict';

const { loadConfig } = require('../src/config');
const { createPool, query, migrate, closePool } = require('../src/db');
const { hashPassword, nowSql, publicId } = require('../src/crypto-util');
const { createStorage } = require('../src/storage');
const { minimalPdf } = require('./pdf');

async function seed() {
  const config = loadConfig();
  if (!config.previewMode) {
    throw new Error('Seed is only allowed in PREVIEW_MODE');
  }
  createPool(config);
  await migrate();
  const storage = createStorage(config);

  const existing = await query(`SELECT id FROM users WHERE email = :email`, { email: 'pelda.szerzo@example.invalid' });
  if (existing[0]) {
    console.log('Preview example data already present');
    await closePool();
    return;
  }

  const userResult = await query(
    `INSERT INTO users (email, password_hash, email_verified_at, display_name, mtmt_id, mtmt_url, orcid, affiliation, show_email_public, locale, created_at)
     VALUES (:email, :hash, :verified, :name, :mtmt, :url, :orcid, :affiliation, 0, 'hu', :created)`,
    {
      email: 'pelda.szerzo@example.invalid',
      hash: hashPassword('preview-author-1'),
      verified: nowSql(),
      name: 'Példa Szerző',
      mtmt: '10000000',
      url: 'https://m2.mtmt.hu/',
      orcid: '0000-0000-0000-0000',
      affiliation: 'Példa Kar, Példa Egyetem',
      created: nowSql(),
    }
  );

  const papers = [
    {
      title: 'Példa: nyílt hozzáférésű oktatási jegyzet a hivatkozások ellenőrzéséről',
      abstract:
        'Ez egy helyi előnézeti példaadat. Nem valódi beküldés. A szöveg azt mutatja be, hogyan jelenik meg egy közzétett tanulmány a tárban.',
      field: 'Oktatáskutatás',
      keywords: 'példa, előnézet, hivatkozás',
      doi: '',
    },
    {
      title: 'Example: a short note on citation screening for preview',
      abstract:
        'This is clearly labeled local preview example data. It is not a real submission. It shows the English paper page, scores, and citation exports.',
      field: 'Information science',
      keywords: 'example, preview, citation',
      doi: '10.0000/example.preview',
    },
  ];

  for (const item of papers) {
    const pdf = minimalPdf(item.title, 'Local preview example paper. Not a real submission.');
    const storageKey = await storage.put('published', 'example.pdf', pdf);
    const paperResult = await query(
      `INSERT INTO papers
        (public_id, submitter_id, title, abstract, keywords, academic_field, paper_language, doi, authors_json,
         references_text, status, storage_folder, storage_key, original_filename, mime_type, file_sha256,
         is_example, published_at, created_at, updated_at)
       VALUES
        (:public_id, :submitter, :title, :abstract, :keywords, :field, 'hu', :doi, :authors,
         :refs, 'published', 'published', :storage_key, 'example.pdf', 'application/pdf', '',
         1, :now, :now, :now)`,
      {
        public_id: publicId(),
        submitter: userResult.insertId,
        title: item.title,
        abstract: item.abstract,
        keywords: item.keywords,
        field: item.field,
        doi: item.doi,
        authors: JSON.stringify(['Példa Szerző']),
        refs: 'Example reference, not a real citation.',
        storage_key: storageKey,
        now: nowSql(),
      }
    );
    const job = await query(
      `INSERT INTO screening_jobs (paper_id, status, disagreement_threshold, score_combination, created_at, completed_at)
       VALUES (:paper, 'completed', :threshold, 'median', :now, :now)`,
      { paper: paperResult.insertId, threshold: config.disagreementThreshold, now: nowSql() }
    );
    await query(
      `INSERT INTO screening_results
        (paper_id, job_id, citation_accuracy, originality, methodology, overall, findings_json, is_public, created_at)
       VALUES (:paper, :job, 8, 7, 8, 7.67, :findings, 1, :now)`,
      {
        paper: paperResult.insertId,
        job: job.insertId,
        findings: JSON.stringify({
          example: true,
          limits: ['Example preview scores. Not a real AI assessment.'],
        }),
        now: nowSql(),
      }
    );
  }

  console.log('Preview example data seeded');
  console.log('Example author login: pelda.szerzo@example.invalid / preview-author-1');
  await closePool();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
