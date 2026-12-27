'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../src/config');
const { DRIVE_FILE_SCOPE, loadOAuthCredentials, createOAuthClient } = require('../src/drive-oauth');
const { createDriveStorage } = require('../src/storage');

describe('Google Drive OAuth configuration', () => {
  it('uses the narrow drive.file scope and Pal personal account hint', () => {
    const config = loadConfig();
    assert.equal(DRIVE_FILE_SCOPE, 'https://www.googleapis.com/auth/drive.file');
    assert.equal(config.storage.googleOAuth.scope, DRIVE_FILE_SCOPE);
    assert.equal(config.storage.googleOAuth.accountEmail, 'szilagyipal@gmail.com');
    assert.equal(config.disagreementThreshold, 3);
    assert.equal(config.scoreCombination, 'median');
  });

  it('refuses to start Drive storage without OAuth credentials', () => {
    const config = loadConfig();
    const credentials = loadOAuthCredentials(config);
    if (!credentials.refreshToken) {
      assert.throws(() => createOAuthClient(config), /OAuth is not configured/);
      assert.throws(() => createDriveStorage(config), /OAuth is not configured/);
    }
  });
});
