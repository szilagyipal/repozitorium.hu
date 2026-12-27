'use strict';

const { loadConfig } = require('../src/config');
const { createPool, query, closePool } = require('../src/db');
const { nowSql } = require('../src/crypto-util');

async function main() {
  const config = loadConfig();
  createPool(config);
  const due = await query(
    `SELECT r.id, p.public_id, p.title
     FROM rechecks r JOIN papers p ON p.id = r.paper_id
     WHERE r.completed_at IS NULL AND r.due_at <= :now AND p.status = 'published'`,
    { now: nowSql() }
  );
  console.log(JSON.stringify({ due }, null, 2));
  await closePool();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
