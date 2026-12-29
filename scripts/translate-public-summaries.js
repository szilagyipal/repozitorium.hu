'use strict';

const { loadConfig } = require('../src/config');
const { createPool, query, migrate, closePool } = require('../src/db');
const { fillStoredSummaries, needsHungarianTranslation, parseFindings } = require('../src/public-summary');

async function main() {
  const config = loadConfig();
  createPool(config);
  await migrate();
  const paperFilter = process.argv[2] || '';
  const rows = paperFilter
    ? await query(
        `SELECT r.paper_id, r.findings_json, p.public_id
         FROM screening_results r JOIN papers p ON p.id = r.paper_id
         WHERE p.public_id = :id OR p.id = :num`,
        { id: paperFilter, num: Number(paperFilter) || 0 }
      )
    : await query(
        `SELECT r.paper_id, r.findings_json, p.public_id
         FROM screening_results r JOIN papers p ON p.id = r.paper_id`
      );
  let updated = 0;
  let needsWorker = 0;
  for (const row of rows) {
    const findings = fillStoredSummaries(parseFindings(row.findings_json));
    await query(`UPDATE screening_results SET findings_json = :findings WHERE paper_id = :id`, {
      findings: JSON.stringify(findings),
      id: row.paper_id,
    });
    if (needsHungarianTranslation(findings)) {
      needsWorker += 1;
      console.log(`needs Hungarian translation via worker: ${row.public_id}`);
    }
    const jobs = await query(`SELECT id FROM screening_jobs WHERE paper_id = :id`, { id: row.paper_id });
    for (const job of jobs) {
      const runs = await query(`SELECT id, findings_json FROM screening_model_runs WHERE job_id = :id`, { id: job.id });
      for (const run of runs) {
        const runFindings = fillStoredSummaries(parseFindings(run.findings_json));
        await query(`UPDATE screening_model_runs SET findings_json = :findings WHERE id = :id`, {
          findings: JSON.stringify(runFindings),
          id: run.id,
        });
      }
    }
    updated += 1;
    console.log(`updated ${row.public_id}`);
  }
  await closePool();
  console.log(`Public summaries updated for ${updated} paper(s). Scores were not changed.`);
  if (needsWorker) {
    console.log(
      `${needsWorker} paper(s) still need a real Hungarian summary_hu. ` +
        'Run python3 screening/worker.py --regenerate-public-summary <public_id> on the Mac mini worker.'
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
