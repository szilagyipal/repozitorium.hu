'use strict';

const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const { loadConfig } = require('../src/config');
const { authorizationUrl, DRIVE_FILE_SCOPE } = require('../src/drive-oauth');

async function main() {
  const config = loadConfig();
  const code = process.argv[2];
  if (!code) {
    console.log('Open this URL while signed in as', config.storage.googleOAuth.accountEmail);
    console.log(authorizationUrl(config));
    console.log('Then rerun: node scripts/authorize-drive.js AUTHORIZATION_CODE');
    console.log('Requested scope:', DRIVE_FILE_SCOPE);
    return;
  }

  const oauth = config.storage.googleOAuth;
  const client = new google.auth.OAuth2(oauth.clientId, oauth.clientSecret, oauth.redirectUri);
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error('Google did not return a refresh token. Re-run authorization with prompt=consent.');
  }

  fs.mkdirSync(path.dirname(oauth.tokenPath), { recursive: true });
  fs.writeFileSync(
    oauth.tokenPath,
    JSON.stringify(
      {
        client_id: oauth.clientId,
        refresh_token: tokens.refresh_token,
        redirect_uri: oauth.redirectUri,
        scope: DRIVE_FILE_SCOPE,
        account_email: oauth.accountEmail,
      },
      null,
      2
    )
  );
  console.log('Saved the refresh token to', oauth.tokenPath);
  console.log('Do not commit that file.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
