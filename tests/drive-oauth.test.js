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
    assert.equal(config.storage.folders.root, '16pNHEN92VJl1GSBzyBUKU_dmWTc44pdn');
    assert.equal(config.storage.folders.websiteFiles, '1vXHShsXks-jY1TDIr3kQ6qKInW1T8EXh');
    assert.equal(config.storage.folders.new_submissions, '1nzCkmYLtehCkws8-iglLs82rBTcd4XKw');
    assert.equal(config.storage.folders.awaiting_confirmation, '1Hi8T9p5f2dRYgPqvvUQIJ_F7ydK5xeRz');
    assert.equal(config.storage.folders.published, '1J4EioQscls5aVFuPdzjxnnLEl3lMxF6M');
    assert.equal(config.storage.folders.withdrawn, '1mWsudCZMxewofhZujZZkR7cQCAQtypfl');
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
