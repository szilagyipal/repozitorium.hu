'use strict';

const fs = require('fs');
const path = require('path');

function loadDotEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function readJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function bool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function loadConfig() {
  loadDotEnv();
  const root = path.join(__dirname, '..');
  const preview = readJson(path.join(root, 'config', 'preview.json'), {});
  const previewMode = bool(process.env.PREVIEW_MODE, false);

  const disagreementRaw = process.env.DISAGREEMENT_THRESHOLD;
  const combinationRaw = process.env.SCORE_COMBINATION;

  return {
    root,
    previewMode,
    port: Number(process.env.PORT || 3000),
    appUrl: process.env.APP_URL || 'http://127.0.0.1:3000',
    forceHttps: bool(process.env.FORCE_HTTPS, false),
    sessionSecret: process.env.SESSION_SECRET || (previewMode ? 'preview-session-secret-not-for-production' : ''),
    screeningApiToken: process.env.SCREENING_API_TOKEN || (previewMode ? 'preview-screening-token' : ''),
    operatorApiToken: process.env.OPERATOR_API_TOKEN || (previewMode ? 'preview-operator-token' : ''),
    disagreementThreshold:
      disagreementRaw !== undefined && disagreementRaw !== ''
        ? Number(disagreementRaw)
        : previewMode
          ? preview.disagreementThresholdExample
          : null,
    disagreementThresholdIsExample: previewMode && (disagreementRaw === undefined || disagreementRaw === ''),
    scoreCombination:
      combinationRaw || (previewMode ? preview.scoreCombinationExample : ''),
    scoreCombinationIsExample: previewMode && !combinationRaw,
    db: {
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'repo',
      password: process.env.DB_PASSWORD || (previewMode ? 'preview-local-only' : ''),
      database: process.env.DB_NAME || 'repozitorium',
      ssl: bool(process.env.DB_SSL, false),
    },
    mail: {
      host: process.env.SMTP_HOST || '',
      port: Number(process.env.SMTP_PORT || 587),
      secure: bool(process.env.SMTP_SECURE, false),
      user: process.env.SMTP_USER || '',
      password: process.env.SMTP_PASSWORD || '',
      from: process.env.MAIL_FROM || 'repozitorium@jovogazdasag.eu',
    },
    storage: {
      driver: process.env.STORAGE_DRIVER || (previewMode ? 'local' : 'drive'),
      localRoot: path.join(root, 'storage'),
      googleServiceAccountJson: process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '',
      folders: {
        root: process.env.DRIVE_ROOT_FOLDER_ID || '16pNHEN92VJl1GSBzyBUKU_dmWTc44pdn',
        new_submissions: process.env.DRIVE_NEW_SUBMISSIONS_FOLDER_ID || '13xThLaRgAQa7JvCm5PDXG6e4jiP_nbA_',
        awaiting_confirmation: process.env.DRIVE_AWAITING_CONFIRMATION_FOLDER_ID || '1ZGO2ZGEkrcuNajm5-bt0i8j2OdtWs3Js',
        published: process.env.DRIVE_PUBLISHED_FOLDER_ID || '10v9eDGsof6rPWUJ_yXqqcFBemETlgFUp',
        withdrawn: process.env.DRIVE_WITHDRAWN_FOLDER_ID || '1FliBl0wvaAL4EbAmBVgeQqLbZQsXgyfC',
      },
    },
    legal: {
      privacyNoticeVersion: process.env.PRIVACY_NOTICE_VERSION || 'placeholder-unapproved',
      consentVersion: process.env.CONSENT_VERSION || 'placeholder-unapproved',
      privacyNoticeHuPath: process.env.PRIVACY_NOTICE_HU_PATH || path.join(root, 'config', 'legal', 'privacy-notice.hu.md'),
      privacyNoticeEnPath: process.env.PRIVACY_NOTICE_EN_PATH || path.join(root, 'config', 'legal', 'privacy-notice.en.md'),
      consentHuPath: process.env.CONSENT_TEXT_HU_PATH || path.join(root, 'config', 'legal', 'submission-consent.hu.md'),
      consentEnPath: process.env.CONSENT_TEXT_EN_PATH || path.join(root, 'config', 'legal', 'submission-consent.en.md'),
    },
    allowedUploadMimeTypes: ['application/pdf'],
    maxUploadBytes: 25 * 1024 * 1024,
    recheckIntervalMonths: 3,
    controllerName: 'DENTAL-PANNONIA Zrt.',
    privacyContact: 'repozitorium@jovogazdasag.eu',
  };
}

module.exports = { loadConfig };
