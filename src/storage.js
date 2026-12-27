'use strict';

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { google } = require('googleapis');
const { createOAuthClient } = require('./drive-oauth');

const FOLDER_KEYS = ['new_submissions', 'awaiting_confirmation', 'published', 'withdrawn'];

function ensureLocalFolders(root) {
  for (const key of FOLDER_KEYS) {
    fs.mkdirSync(path.join(root, key), { recursive: true });
  }
}

function createLocalStorage(config) {
  const root = config.storage.localRoot;
  ensureLocalFolders(root);

  return {
    driver: 'local',
    async put(folderKey, filename, buffer) {
      const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storageKey = `${Date.now()}-${safe}`;
      const dest = path.join(root, folderKey, storageKey);
      fs.writeFileSync(dest, buffer);
      return storageKey;
    },
    async get(folderKey, storageKey) {
      const dest = path.join(root, folderKey, storageKey);
      if (!fs.existsSync(dest)) return null;
      return fs.readFileSync(dest);
    },
    async move(fromKey, toKey, storageKey) {
      const from = path.join(root, fromKey, storageKey);
      const to = path.join(root, toKey, storageKey);
      if (!fs.existsSync(from)) return;
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
    },
    async remove(folderKey, storageKey) {
      const dest = path.join(root, folderKey, storageKey);
      if (fs.existsSync(dest)) fs.unlinkSync(dest);
    },
  };
}

function createDriveStorage(config) {
  const { client } = createOAuthClient(config);
  const drive = google.drive({ version: 'v3', auth: client });

  function folderId(folderKey) {
    const id = config.storage.folders[folderKey];
    if (!id) throw new Error(`Missing Drive folder id for ${folderKey}`);
    return id;
  }

  return {
    driver: 'drive',
    async put(folderKey, filename, buffer) {
      const response = await drive.files.create({
        requestBody: {
          name: filename,
          parents: [folderId(folderKey)],
        },
        media: {
          mimeType: 'application/pdf',
          body: Readable.from(buffer),
        },
        fields: 'id',
        supportsAllDrives: false,
      });
      return response.data.id;
    },
    async get(folderKey, storageKey) {
      const response = await drive.files.get(
        { fileId: storageKey, alt: 'media' },
        { responseType: 'arraybuffer' }
      );
      return Buffer.from(response.data);
    },
    async move(fromKey, toKey, storageKey) {
      await drive.files.update({
        fileId: storageKey,
        addParents: folderId(toKey),
        removeParents: folderId(fromKey),
        fields: 'id, parents',
      });
    },
    async remove(folderKey, storageKey) {
      await drive.files.delete({ fileId: storageKey });
    },
    async checkFolderAccess() {
      const results = {};
      for (const key of FOLDER_KEYS) {
        const id = folderId(key);
        const response = await drive.files.get({
          fileId: id,
          fields: 'id, name, mimeType',
        });
        results[key] = {
          id: response.data.id,
          name: response.data.name,
          mimeType: response.data.mimeType,
        };
      }
      return results;
    },
  };
}

function createStorage(config) {
  if (config.storage.driver === 'drive') return createDriveStorage(config);
  return createLocalStorage(config);
}

module.exports = { createStorage, createDriveStorage };
