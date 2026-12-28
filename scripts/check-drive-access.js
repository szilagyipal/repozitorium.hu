'use strict';

const { loadConfig } = require('../src/config');
const { createDriveStorage } = require('../src/storage');

async function main() {
  const config = loadConfig();
  const storage = createDriveStorage(config);
  const folders = await storage.checkFolderAccess();
  console.log(JSON.stringify({ account: config.storage.googleOAuth.accountEmail, folders }, null, 2));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
