'use strict';

const { loadConfig } = require('../src/config');
const { createPool, migrate, closePool } = require('../src/db');
const { runRetentionCleanup } = require('../src/retention');

async function main() {
  const config = loadConfig();
  createPool(config);
  await migrate();
  const result = await runRetentionCleanup();
  await closePool();
  console.log(JSON.stringify(result));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
