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
  await ensureColumn('consent_records', 'paper_closed_at', 'DATETIME NULL');
  await ensureColumn('consent_records', 'record_type', "VARCHAR(32) NOT NULL DEFAULT 'submission'");
  await ensureColumn('consent_records', 'user_name', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'user_email', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'privacy_notice_date', "VARCHAR(32) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'consent_recheck', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('consent_records', 'consent_deposit', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('consent_records', 'doi_declaration', "VARCHAR(16) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'declared_doi', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'consent_zenodo', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('consent_records', 'zenodo_declaration_version', "VARCHAR(64) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'zenodo_declaration_text', 'TEXT NULL');
  await ensureColumn('consent_records', 'accepted_text', 'MEDIUMTEXT NULL');
  await ensureColumn('consent_records', 'archive_basename', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'archive_local_markdown', "VARCHAR(512) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'archive_local_json', "VARCHAR(512) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'archive_drive_markdown_id', "VARCHAR(128) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'archive_drive_json_id', "VARCHAR(128) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'publication_year', "VARCHAR(16) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'source_url', 'VARCHAR(2048) NULL');
  await ensureColumn('papers', 'source_citation', 'TEXT NULL');
  await ensureColumn('papers', 'openalex_declaration', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('papers', 'openalex_declaration_at', 'DATETIME NULL');
  await ensureColumn('papers', 'openalex_declaration_version', "VARCHAR(64) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'openalex_declaration_text', 'TEXT NULL');
  await ensureColumn('papers', 'openalex_id', "VARCHAR(64) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'analysis_public', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('papers', 'analysis_public_at', 'DATETIME NULL');
  await ensureColumn('consent_records', 'consent_openalex', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('consent_records', 'openalex_declaration_version', "VARCHAR(64) NOT NULL DEFAULT ''");
  await ensureColumn('consent_records', 'openalex_declaration_text', 'TEXT NULL');
  await ensureColumn('papers', 'doi_declaration', "VARCHAR(16) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'zenodo_consent', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('papers', 'zenodo_consent_at', 'DATETIME NULL');
  await ensureColumn('papers', 'zenodo_consent_version', "VARCHAR(64) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'zenodo_consent_text', 'TEXT NULL');
  await ensureColumn('papers', 'zenodo_deposition_id', "VARCHAR(64) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'zenodo_record_id', "VARCHAR(64) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'zenodo_doi', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'zenodo_status', "VARCHAR(32) NOT NULL DEFAULT ''");
  await ensureColumn('papers', 'zenodo_error', 'TEXT NULL');
  await ensureColumn('papers', 'zenodo_attempts', 'INT UNSIGNED NOT NULL DEFAULT 0');
  await ensureColumn('papers', 'zenodo_updated_at', 'DATETIME NULL');
  await ensureColumn('withdrawal_notices', 'zenodo_deposition_id', "VARCHAR(64) NOT NULL DEFAULT ''");
  await ensureColumn('withdrawal_notices', 'zenodo_record_id', "VARCHAR(64) NOT NULL DEFAULT ''");
  await ensureColumn('withdrawal_notices', 'zenodo_doi', "VARCHAR(255) NOT NULL DEFAULT ''");
}

async function ensureColumn(table, column, definition) {
  const columns = await getPool().query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (!columns[0].length) {
    await getPool().query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = { createPool, getPool, query, withTransaction, migrate, closePool };
