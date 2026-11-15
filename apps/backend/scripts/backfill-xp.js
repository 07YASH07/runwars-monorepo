#!/usr/bin/env node
/**
 * Optional, owner-approved XP backfill for activities recorded BEFORE the XP
 * system existed (runs.verification_status IS NULL). Awards the same amount a
 * verified activity earns today (10 XP + 10 per km, max 200). Flagged,
 * unverified and rejected activities get nothing.
 *
 * Safety:
 *   - Dry run by default; nothing is written without --apply.
 *   - Idempotent: each activity is backfilled at most once (unique ledger key),
 *     so re-running never double-awards.
 *   - Requires migrate-v8 and migrate-v10.
 *
 * Usage (DATABASE_URL must point at the intended database):
 *   node apps/backend/scripts/backfill-xp.js            # report only
 *   node apps/backend/scripts/backfill-xp.js --apply    # write XP
 */
const { Pool } = require('pg');

const url = process.env.DATABASE_URL;
const apply = process.argv.includes('--apply');

async function main() {
  if (!url) throw new Error('DATABASE_URL is not set.');
  const local = /localhost|127\.0\.0\.1/.test(url);
  console.log(`Database: ${url.replace(/\/\/([^:@/]+)(:[^@]*)?@/, '//$1:***@')}${local ? '' : '  (REMOTE)'}`);
  console.log(`Mode:     ${apply ? 'APPLY (will write)' : 'dry run (no changes)'}`);
  const pool = new Pool({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: false }, max: 1 });
  try {
    const amount = `LEAST(200, 10 + ROUND(r.distance_meters / 1000.0 * 10))::int`;
    const pending = `FROM runs r JOIN users u ON u.id = r.user_id
                     WHERE r.verification_status IS NULL
                       AND NOT EXISTS (SELECT 1 FROM xp_events e WHERE e.kind = 'backfill' AND e.source_type = 'run'
                                         AND e.source_id = r.id::text AND e.user_id = r.user_id AND e.reverses_event_id IS NULL)`;
    const summary = (await pool.query(`SELECT COUNT(*)::int AS activities, COUNT(DISTINCT r.user_id)::int AS players, COALESCE(SUM(${amount}), 0)::int AS xp ${pending}`)).rows[0];
    console.log(`Would award ${summary.xp} XP for ${summary.activities} legacy activities to ${summary.players} players.`);
    if (!apply) {
      console.log('\nDry run complete. Re-run with --apply to write.');
      return;
    }
    const r = await pool.query(
      `INSERT INTO xp_events (user_id, kind, amount, source_type, source_id)
       SELECT r.user_id, 'backfill', ${amount}, 'run', r.id::text ${pending}
       ON CONFLICT (user_id, kind, source_type, source_id) WHERE reverses_event_id IS NULL DO NOTHING`
    );
    console.log(`\nDone: ${r.rowCount} activities backfilled.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Refused:', err.message);
  process.exit(1);
});
