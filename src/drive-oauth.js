'use strict';

const fs = require('fs');
const { google } = require('googleapis');

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

function readTokenFile(tokenPath) {
  if (!tokenPath || !fs.existsSync(tokenPath)) return {};
  return JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
}

function loadOAuthCredentials(config) {
  const oauth = config.storage.googleOAuth;
  const fileTokens = readTokenFile(oauth.tokenPath);
  return {
    clientId: oauth.clientId || fileTokens.client_id || '',
    clientSecret: oauth.clientSecret || fileTokens.client_secret || '',
    redirectUri: oauth.redirectUri || fileTokens.redirect_uri || '',
    refreshToken: oauth.refreshToken || fileTokens.refresh_token || '',
    accountEmail: oauth.accountEmail,
    scope: oauth.scope || DRIVE_FILE_SCOPE,
  };
}

function createOAuthClient(config) {
  const credentials = loadOAuthCredentials(config);
  if (!credentials.clientId || !credentials.clientSecret || !credentials.refreshToken) {
    throw new Error(
      'Google Drive OAuth is not configured. Set GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, and GOOGLE_OAUTH_REFRESH_TOKEN, or store the refresh token in GOOGLE_OAUTH_TOKEN_PATH.'
    );
  }
  const client = new google.auth.OAuth2(
    credentials.clientId,
    credentials.clientSecret,
    credentials.redirectUri
  );
  client.setCredentials({ refresh_token: credentials.refreshToken });
  return { client, credentials };
}

function authorizationUrl(config) {
  const oauth = config.storage.googleOAuth;
  if (!oauth.clientId || !oauth.clientSecret) {
    throw new Error('GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are required to start authorization');
  }
  const client = new google.auth.OAuth2(oauth.clientId, oauth.clientSecret, oauth.redirectUri);
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [oauth.scope || DRIVE_FILE_SCOPE],
    login_hint: oauth.accountEmail,
  });
}

module.exports = {
  DRIVE_FILE_SCOPE,
  loadOAuthCredentials,
  createOAuthClient,
  authorizationUrl,
};
