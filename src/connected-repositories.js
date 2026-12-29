'use strict';

const { query } = require('./db');
const { nowSql } = require('./crypto-util');
const { markDeletedIfPresent } = require('./oai-pmh');
const { markZenodoWithdrawn, createZenodoClient } = require('./zenodo');

async function logNotification({ paperPublicId, repository, action, status, detail }) {
  await query(
    `INSERT INTO repository_notifications
      (paper_public_id, repository, action, status, detail_json, created_at)
     VALUES (:paper, :repository, :action, :status, :detail, :created)`,
    {
      paper: paperPublicId,
      repository,
      action,
      status,
      detail: JSON.stringify(detail || {}),
      created: nowSql(),
    }
  );
}

async function notifyOaiWithdraw(paper) {
  const rows = await query(`SELECT public_id, status FROM oai_records WHERE public_id = :id`, { id: paper.public_id });
  if (!rows[0]) return { status: 'skipped', detail: { reason: 'no_oai_record' } };
  await markDeletedIfPresent(paper.public_id);
  return { status: 'ok', detail: { policy: 'deletedRecord=persistent', header: 'status=deleted' } };
}

async function notifyZenodoWithdraw(config, paper, notice, options) {
  if (!paper.zenodo_deposition_id && !paper.zenodo_record_id) {
    return { status: 'skipped', detail: { reason: 'no_zenodo_record' } };
  }
  try {
    const result = await markZenodoWithdrawn(config, paper, notice, {
      client: options.zenodoClient || options.client,
      fetch: options.zenodoFetch || options.fetch,
    });
    if (result.skipped) return { status: 'skipped', detail: result };
    return { status: 'ok', detail: result };
  } catch (err) {
    return { status: 'failed', detail: { error: err.message || String(err), status: err.status || null } };
  }
}

const CONNECTED_REPOSITORIES = [
  {
    id: 'oai',
    async withdraw({ paper }) {
      return notifyOaiWithdraw(paper);
    },
  },
  {
    id: 'zenodo',
    async withdraw({ config, paper, notice, options }) {
      return notifyZenodoWithdraw(config, paper, notice, options || {});
    },
  },
];

async function notifyWithdrawal(config, paper, notice, options = {}) {
  const results = [];
  for (const repository of CONNECTED_REPOSITORIES) {
    let outcome;
    try {
      outcome = await repository.withdraw({ config, paper, notice, options });
    } catch (err) {
      outcome = { status: 'failed', detail: { error: err.message || String(err) } };
    }
    await logNotification({
      paperPublicId: paper.public_id,
      repository: repository.id,
      action: 'withdraw',
      status: outcome.status,
      detail: outcome.detail,
    });
    results.push({ repository: repository.id, ...outcome });
  }
  return results;
}

async function retryFailedWithdrawalNotifications(config, options = {}) {
  const failed = await query(
    `SELECT n.* FROM repository_notifications n
     INNER JOIN (
       SELECT paper_public_id, repository, MAX(id) AS max_id
       FROM repository_notifications
       WHERE action = 'withdraw'
       GROUP BY paper_public_id, repository
     ) latest ON latest.max_id = n.id
     WHERE n.status = 'failed'`
  );
  const results = [];
  for (const row of failed) {
    const notices = await query(`SELECT * FROM withdrawal_notices WHERE paper_public_id = :id`, {
      id: row.paper_public_id,
    });
    const notice = notices[0];
    if (!notice) continue;
    const snapshot = {
      public_id: notice.paper_public_id,
      title: notice.title,
      abstract: '',
      zenodo_deposition_id: notice.zenodo_deposition_id,
      zenodo_record_id: notice.zenodo_record_id,
      zenodo_doi: notice.zenodo_doi,
      doi: notice.zenodo_doi,
    };
    const repository = CONNECTED_REPOSITORIES.find((item) => item.id === row.repository);
    if (!repository) continue;
    let outcome;
    try {
      outcome = await repository.withdraw({ config, paper: snapshot, notice, options });
    } catch (err) {
      outcome = { status: 'failed', detail: { error: err.message || String(err) } };
    }
    await logNotification({
      paperPublicId: notice.paper_public_id,
      repository: repository.id,
      action: 'withdraw',
      status: outcome.status,
      detail: outcome.detail,
    });
    results.push({ paperPublicId: notice.paper_public_id, repository: repository.id, ...outcome });
  }
  return results;
}

module.exports = {
  CONNECTED_REPOSITORIES,
  notifyWithdrawal,
  retryFailedWithdrawalNotifications,
  logNotification,
  createZenodoClient,
};
