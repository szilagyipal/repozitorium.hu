'use strict';

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

let pool;

function createPool(config) {
  const options = {
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    waitForConnections: true,
    connectionLimit: 10,
    namedPlaceholders: true,
    timezone: 'Z',
    charset: 'utf8mb4',
  };
  if (config.db.ssl) {
    options.ssl = { rejectUnauthorized: true };
  }
  pool = mysql.createPool(options);
  return pool;
}

function getPool() {
  if (!pool) throw new Error('Database pool is not initialised');
  return pool;
}

async function query(sql, params) {
  const [rows] = await getPool().execute(sql, params);
  return rows;
}

async function withTransaction(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  const statements = sql
    .split(/;\s*$/m)
    .map((part) => part.trim())
    .filter(Boolean);
  for (const statement of statements) {
    await getPool().query(statement);
  }
}

async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = { createPool, getPool, query, withTransaction, migrate, closePool };
