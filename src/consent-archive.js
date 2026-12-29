'use strict';

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { google } = require('googleapis');
const { query } = require('./db');
const { nowSql } = require('./crypto-util');
const { readLegal } = require('./legal');
const { createOAuthClient } = require('./drive-oauth');

function budapestStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Budapest',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type) => (parts.find((part) => part.type === type) || {}).value;
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}:${pick('second')} Europe/Budapest`;
}

function utcStamp(date = new Date()) {
  return `${date.toISOString().replace('T', ' ').replace('Z', '')} UTC`;
}

function checkboxSummary(locale, record) {
  if (record.recordType === 'registration') {
    return locale === 'en'
      ? 'The user acknowledged the privacy notice at registration.'
      : 'A felhasználó a regisztrációkor tudomásul vette az adatkezelési tájékoztatót.';
  }
  if (record.recordType === 'openalex') {
    return locale === 'en'
      ? `OpenAlex and scholarly index declaration: ${record.consentOpenalex ? 'yes' : 'no'}`
      : `OpenAlex és tudományos index nyilatkozat: ${record.consentOpenalex ? 'igen' : 'nem'}`;
  }
  const lines =
    locale === 'en'
      ? [
          `Privacy notice acknowledged: ${record.acknowledgedPrivacy ? 'yes' : 'no'}`,
          `AI screening consent: ${record.consentScreening ? 'yes' : 'no'}`,
          `Publication after confirmation: ${record.consentPublication ? 'yes' : 'no'}`,
          `AI training consent: ${record.consentTraining ? 'yes' : 'no'}`,
          `Three-month re-screening consent: ${record.consentRecheck ? 'yes' : 'no'}`,
          `Right to deposit and publish under CC BY 4.0: ${record.consentDeposit ? 'yes' : 'no'}`,
          `DOI declaration: ${record.doiDeclaration === 'has_doi' ? `has DOI ${record.declaredDoi || ''}`.trim() : record.doiDeclaration === 'no_doi' ? 'no DOI' : 'not recorded'}`,
          `Zenodo DOI registration consent: ${record.consentZenodo ? 'yes' : 'no'}`,
          `OpenAlex and scholarly index declaration: ${record.consentOpenalex ? 'yes' : 'no'}`,
          `Co-authors agreed: ${record.coauthorsAgreed ? 'yes' : 'no'}`,
        ]
      : [
          `Adatkezelési tájékoztató tudomásulvétele: ${record.acknowledgedPrivacy ? 'igen' : 'nem'}`,
          `AI-vizsgálati hozzájárulás: ${record.consentScreening ? 'igen' : 'nem'}`,
          `Közzététel a megerősítés után: ${record.consentPublication ? 'igen' : 'nem'}`,
          `AI-tanítási hozzájárulás: ${record.consentTraining ? 'igen' : 'nem'}`,
          `Háromhavi újravizsgálati hozzájárulás: ${record.consentRecheck ? 'igen' : 'nem'}`,
          `Jogosultság a feltöltésre és a CC BY 4.0 közzétételre: ${record.consentDeposit ? 'igen' : 'nem'}`,
          `DOI-nyilatkozat: ${record.doiDeclaration === 'has_doi' ? `van DOI: ${record.declaredDoi || ''}`.trim() : record.doiDeclaration === 'no_doi' ? 'nincs DOI' : 'nincs rögzítve'}`,
          `Zenodo DOI-regisztrációs hozzájárulás: ${record.consentZenodo ? 'igen' : 'nem'}`,
          `OpenAlex és tudományos index nyilatkozat: ${record.consentOpenalex ? 'igen' : 'nem'}`,
          `Társszerzők hozzájárultak: ${record.coauthorsAgreed ? 'igen' : 'nem'}`,
        ];
  return lines.join('\n');
}

function legalBody(config, record) {
  if (record.recordType === 'registration') {
    const legal = readLegal(config, 'privacy', record.locale);
    return legal.markdown || (record.locale === 'en' ? 'Privacy notice text was not available on the server.' : 'Az adatkezelési tájékoztató szövege nem volt elérhető a kiszolgálón.');
  }
  const legal = readLegal(config, 'consent', record.locale);
  return legal.markdown || (record.locale === 'en' ? 'Submission consent text was not available on the server.' : 'A beküldési hozzájárulás szövege nem volt elérhető a kiszolgálón.');
}

function buildRecordFiles(config, record, now = new Date()) {
  const acceptedText = legalBody(config, record);
  const summary = checkboxSummary(record.locale, record);
  const title =
    record.recordType === 'registration'
      ? record.locale === 'en'
        ? 'Registration privacy acknowledgement'
        : 'Regisztrációs adatvédelmi tudomásulvétel'
      : record.recordType === 'openalex'
        ? record.locale === 'en'
          ? 'OpenAlex and scholarly index declaration'
          : 'OpenAlex és tudományos index nyilatkozat'
        : record.locale === 'en'
          ? 'Per-paper submission declaration'
          : 'Tanulmányonkénti beküldési nyilatkozat';
  const markdown = [
    `# ${title}`,
    '',
    `- Name: ${record.userName}`,
    `- Email: ${record.userEmail}`,
    `- UTC: ${utcStamp(now)}`,
    `- Europe/Budapest: ${budapestStamp(now)}`,
    `- Privacy notice version: ${record.privacyNoticeVersion}`,
    `- Privacy notice date: ${record.privacyNoticeDate || ''}`,
    `- Consent version: ${record.consentVersion}`,
    record.paperTitle ? `- Paper title: ${record.paperTitle}` : '',
    record.paperPublicId ? `- Paper ID: ${record.paperPublicId}` : '',
    record.openalexDeclarationVersion ? `- OpenAlex declaration version: ${record.openalexDeclarationVersion}` : '',
    record.zenodoDeclarationVersion ? `- Zenodo declaration version: ${record.zenodoDeclarationVersion}` : '',
    '',
    '## Accepted statements',
    '',
    summary,
    '',
    record.openalexDeclarationText ? '## OpenAlex declaration text' : '',
    record.openalexDeclarationText || '',
    record.openalexDeclarationText ? '' : '',
    record.zenodoDeclarationText ? '## Zenodo declaration text' : '',
    record.zenodoDeclarationText || '',
    record.zenodoDeclarationText ? '' : '',
    '## Full accepted text',
    '',
    acceptedText,
    '',
  ]
    .filter((line) => line !== '')
    .join('\n');

  const json = {
    recordType: record.recordType,
    userId: record.userId,
    userName: record.userName,
    userEmail: record.userEmail,
    utc: utcStamp(now),
    europeBudapest: budapestStamp(now),
    privacyNoticeVersion: record.privacyNoticeVersion,
    privacyNoticeDate: record.privacyNoticeDate || '',
    consentVersion: record.consentVersion,
    locale: record.locale,
    paperTitle: record.paperTitle || '',
    paperPublicId: record.paperPublicId || '',
    paperId: record.paperId || null,
    statements: {
      acknowledgedPrivacy: Boolean(record.acknowledgedPrivacy),
      consentScreening: Boolean(record.consentScreening),
      consentPublication: Boolean(record.consentPublication),
      consentTraining: Boolean(record.consentTraining),
      consentRecheck: Boolean(record.consentRecheck),
      consentDeposit: Boolean(record.consentDeposit),
      doiDeclaration: record.doiDeclaration || '',
      declaredDoi: record.declaredDoi || '',
      consentZenodo: Boolean(record.consentZenodo),
      consentOpenalex: Boolean(record.consentOpenalex),
      coauthorsAgreed: Boolean(record.coauthorsAgreed),
    },
    openalexDeclarationVersion: record.openalexDeclarationVersion || '',
    openalexDeclarationText: record.openalexDeclarationText || '',
    zenodoDeclarationVersion: record.zenodoDeclarationVersion || '',
    zenodoDeclarationText: record.zenodoDeclarationText || '',
    summary,
    acceptedText,
  };

  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const base = `${record.recordType}-${record.userId}-${stamp}`;
  return { markdown, json, base, acceptedText, summary };
}

function emailCopy(record, files, now = new Date()) {
  const hu = record.locale !== 'en';
  const subject =
    record.recordType === 'registration'
      ? hu
        ? 'repozitorium.hu — a regisztrációs adatvédelmi nyilatkozat másolata'
        : 'repozitorium.hu — copy of your registration privacy acknowledgement'
      : record.recordType === 'openalex'
        ? hu
          ? 'repozitorium.hu — az OpenAlex-nyilatkozat másolata'
          : 'repozitorium.hu — copy of your OpenAlex declaration'
        : hu
          ? 'repozitorium.hu — a beküldési nyilatkozat másolata'
          : 'repozitorium.hu — copy of your submission declaration';
  const intro = hu
    ? 'Ez a levél a repozitorium.hu oldalon elfogadott nyilatkozat olvasható másolata. Őrizze meg.'
    : 'This message is a readable copy of the declaration you accepted on repozitorium.hu. Please keep it.';
  const text = `${intro}

${files.markdown}
`;
  return { subject, text, now };
}

function createDriveArchive(config) {
  const folderId = config.consentArchive.driveFolderId;
  if (!folderId) return null;
  if (config.previewMode && config.storage.driver !== 'drive') return null;
  try {
    const { client } = createOAuthClient(config);
    const drive = google.drive({ version: 'v3', auth: client });
    return {
      async upload(filename, mimeType, buffer) {
        const response = await drive.files.create({
          requestBody: { name: filename, parents: [folderId] },
          media: { mimeType, body: Readable.from(buffer) },
          fields: 'id',
        });
        return response.data.id;
      },
    };
  } catch (err) {
    console.error('Consent archive Drive client is not available', err.message || err);
    return null;
  }
}

function writeLocalCopy(dir, filename, contents) {
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, filename);
  fs.writeFileSync(dest, contents);
  return dest;
}

async function persistConsentRecord(config, mailer, record, options = {}) {
  const now = options.now || new Date();
  const files = buildRecordFiles(config, record, now);
  const insert = await query(
    `INSERT INTO consent_records
      (user_id, paper_id, record_type, user_name, user_email, privacy_notice_version, privacy_notice_date,
       consent_version, acknowledged_privacy, consent_ai_screening, consent_publication_after_confirm,
       consent_ai_training, consent_recheck, consent_deposit, doi_declaration, declared_doi, consent_zenodo,
       zenodo_declaration_version, zenodo_declaration_text, consent_openalex, openalex_declaration_version, openalex_declaration_text,
       coauthors_agreed, locale, accepted_text, archive_basename, created_at)
     VALUES
      (:user, :paper, :type, :name, :email, :privacy, :privacyDate, :consent, :ack, :screening, :publication,
       :training, :recheck, :deposit, :doiDeclaration, :declaredDoi, :zenodo, :zenodoVersion, :zenodoText,
       :openalex, :openalexVersion, :openalexText, :coauthors, :locale, :text, :basename, :created)`,
    {
      user: record.userId,
      paper: record.paperId || null,
      type: record.recordType,
      name: record.userName,
      email: record.userEmail,
      privacy: record.privacyNoticeVersion,
      privacyDate: record.privacyNoticeDate || '',
      consent: record.consentVersion,
      ack: record.acknowledgedPrivacy ? 1 : 0,
      screening: record.consentScreening ? 1 : 0,
      publication: record.consentPublication ? 1 : 0,
      training: record.consentTraining ? 1 : 0,
      recheck: record.consentRecheck ? 1 : 0,
      deposit: record.consentDeposit ? 1 : 0,
      doiDeclaration: record.doiDeclaration || '',
      declaredDoi: record.declaredDoi || '',
      zenodo: record.consentZenodo ? 1 : 0,
      zenodoVersion: record.zenodoDeclarationVersion || '',
      zenodoText: record.zenodoDeclarationText || '',
      openalex: record.consentOpenalex ? 1 : 0,
      openalexVersion: record.openalexDeclarationVersion || '',
      openalexText: record.openalexDeclarationText || '',
      coauthors: record.coauthorsAgreed ? 1 : 0,
      locale: record.locale,
      text: files.acceptedText,
      basename: files.base,
      created: nowSql(),
    }
  );

  const localDir = config.consentArchive.localDir;
  let localMarkdown = '';
  let localJson = '';
  if (localDir) {
    localMarkdown = writeLocalCopy(localDir, `${files.base}.md`, files.markdown);
    localJson = writeLocalCopy(localDir, `${files.base}.json`, `${JSON.stringify(files.json, null, 2)}\n`);
  }

  const drive = options.driveArchive === undefined ? createDriveArchive(config) : options.driveArchive;
  let driveMarkdownId = '';
  let driveJsonId = '';
  if (drive) {
    driveMarkdownId = await drive.upload(`${files.base}.md`, 'text/markdown', Buffer.from(files.markdown, 'utf8'));
    driveJsonId = await drive.upload(`${files.base}.json`, 'application/json', Buffer.from(`${JSON.stringify(files.json, null, 2)}\n`, 'utf8'));
  }

  await query(
    `UPDATE consent_records
     SET archive_local_markdown = :md, archive_local_json = :json, archive_drive_markdown_id = :driveMd, archive_drive_json_id = :driveJson
     WHERE id = :id`,
    {
      md: localMarkdown,
      json: localJson,
      driveMd: driveMarkdownId,
      driveJson: driveJsonId,
      id: insert.insertId,
    }
  );

  const mail = emailCopy(record, files, now);
  await mailer.send({ to: record.userEmail, subject: mail.subject, text: mail.text });

  return { id: insert.insertId, files, localMarkdown, localJson, driveMarkdownId, driveJsonId };
}

module.exports = {
  persistConsentRecord,
  buildRecordFiles,
  budapestStamp,
  utcStamp,
  createDriveArchive,
};
