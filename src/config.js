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

function bool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function zenodoBaseUrlFromEnv() {
  const override = String(process.env.ZENODO_BASE_URL || '').trim();
  if (override) return override.replace(/\/$/, '');
  if (bool(process.env.ZENODO_SANDBOX, false)) return 'https://sandbox.zenodo.org';
  return 'https://zenodo.org';
}

function loadConfig() {
  loadDotEnv();
  const root = path.join(__dirname, '..');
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
        : 3,
    scoreCombination: combinationRaw || 'median',
    db: {
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'repo',
      password: process.env.DB_PASSWORD || (previewMode ? 'preview-local-only' : ''),
      database: process.env.DB_NAME || 'repozitorium',
      ssl: bool(process.env.DB_SSL, false),
    },
    mail: {
      transport: (process.env.MAIL_TRANSPORT || (previewMode ? 'preview' : 'graph')).toLowerCase(),
      host: process.env.SMTP_HOST || '',
      port: Number(process.env.SMTP_PORT || 587),
      secure: bool(process.env.SMTP_SECURE, false),
      user: process.env.SMTP_USER || '',
      password: process.env.SMTP_PASSWORD || '',
      from: process.env.MAIL_FROM || 'repozitorium@jovogazdasag.eu',
      graph: {
        tenantId: process.env.MS_GRAPH_TENANT_ID || '',
        clientId: process.env.MS_GRAPH_CLIENT_ID || '',
        clientSecret: process.env.MS_GRAPH_CLIENT_SECRET || '',
      },
    },
    storage: {
      driver: process.env.STORAGE_DRIVER || (previewMode ? 'local' : 'drive'),
      localRoot: path.join(root, 'storage'),
      googleOAuth: {
        clientId: process.env.GOOGLE_OAUTH_CLIENT_ID || '',
        clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET || '',
        redirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI || 'http://127.0.0.1:53682/oauth2callback',
        refreshToken: process.env.GOOGLE_OAUTH_REFRESH_TOKEN || '',
        tokenPath: process.env.GOOGLE_OAUTH_TOKEN_PATH || path.join(root, 'data', 'google-drive-oauth.json'),
        accountEmail: process.env.GOOGLE_OAUTH_ACCOUNT_EMAIL || 'szilagyipal@gmail.com',
        scope: 'https://www.googleapis.com/auth/drive.file',
      },
      folders: {
        root: process.env.DRIVE_ROOT_FOLDER_ID || '16pNHEN92VJl1GSBzyBUKU_dmWTc44pdn',
        websiteFiles: process.env.DRIVE_WEBSITE_FILES_FOLDER_ID || '1vXHShsXks-jY1TDIr3kQ6qKInW1T8EXh',
        new_submissions: process.env.DRIVE_NEW_SUBMISSIONS_FOLDER_ID || '1nzCkmYLtehCkws8-iglLs82rBTcd4XKw',
        awaiting_confirmation: process.env.DRIVE_AWAITING_CONFIRMATION_FOLDER_ID || '1Hi8T9p5f2dRYgPqvvUQIJ_F7ydK5xeRz',
        published: process.env.DRIVE_PUBLISHED_FOLDER_ID || '1J4EioQscls5aVFuPdzjxnnLEl3lMxF6M',
        withdrawn: process.env.DRIVE_WITHDRAWN_FOLDER_ID || '1mWsudCZMxewofhZujZZkR7cQCAQtypfl',
      },
    },
    consentArchive: {
      localDir:
        process.env.CONSENT_ARCHIVE_DIR ||
        (previewMode ? path.join(root, 'data', 'consent-archive') : ''),
      driveFolderId: process.env.CONSENT_ARCHIVE_DRIVE_FOLDER_ID || '',
    },
    legal: {
      privacyNoticeVersion: process.env.PRIVACY_NOTICE_VERSION || 'placeholder-unapproved',
      privacyNoticeDate: process.env.PRIVACY_NOTICE_DATE || '',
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
    openalex: {
      apiKey: process.env.OPENALEX_API_KEY || '',
      mailto: process.env.OPENALEX_MAILTO || process.env.USER_EMAIL || 'repozitorium@jovogazdasag.eu',
    },
    oai: {
      repositoryName: 'repozitorium.hu',
      adminEmail: 'repozitorium@jovogazdasag.eu',
      pageSize: Number(process.env.OAI_PAGE_SIZE || 50),
    },
    zenodo: {
      token: process.env.ZENODO_TOKEN || '',
      sandbox: bool(process.env.ZENODO_SANDBOX, false),
      baseUrl: zenodoBaseUrlFromEnv(),
      retryDelayMs: Number(process.env.ZENODO_RETRY_DELAY_MS || 250),
      attempts: Number(process.env.ZENODO_ATTEMPTS || 3),
    },
  };
}

module.exports = { loadConfig };
