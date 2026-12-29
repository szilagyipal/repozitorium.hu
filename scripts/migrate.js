'use strict';

const { loadConfig } = require('../src/config');
const { createPool, migrate, closePool } = require('../src/db');
const { refreshHarvestRecords } = require('../src/oai-pmh');

async function main() {
  const config = loadConfig();
  createPool(config);
  await migrate();
  await refreshHarvestRecords(config);
  await closePool();
  console.log('Migration complete');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
