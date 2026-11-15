#!/usr/bin/env node
/**
 * Grants the Super Admin role to ONE existing account. This is the only way to
 * create the first Super Admin; after that, Super Admins manage roles in the
 * admin panel (every change is audited).
 *
 * Safety:
 *   - Dry run by default. Nothing is written unless --apply is given.
 *   - --confirm must repeat the email exactly.
 *   - Refuses unknown, suspended/banned or Google-only (no password) accounts.
 *   - Writes an admin_audit_log entry in the same transaction.
 *   - Requires the v6 admin migration (migrate-v6-admin.sql).
 *
 * Usage (only with the owner's approval, and DATABASE_URL pointing at the intended database):
 *   node apps/backend/scripts/grant-super-admin.js --email owner@example.com --confirm owner@example.com
 *   node apps/backend/scripts/grant-super-admin.js --email owner@example.com --confirm owner@example.com --apply
 */
const { Pool } = require('pg');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
}

function redact(url) {
  return url.replace(/\/\/([^:@/]+)(:[^@]*)?@/, '//$1:***@');
}

async function main() {
  const email = (arg('email') || '').trim().toLowerCase();
  const confirm = (arg('confirm') || '').trim().toLowerCase();
  const apply = process.argv.includes('--apply');
  const url = process.env.DATABASE_URL;

  if (!url) throw new Error('DATABASE_URL is not set.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Pass --email <account email>.');
  if (confirm !== email) throw new Error('--confirm must repeat the same email.');

  const local = /localhost|127\.0\.0\.1/.test(url);
  console.log(`Database: ${redact(url)}${local ? '' : '  (REMOTE)'}`);
  console.log(`Account:  ${email}`);
  console.log(`Mode:     ${apply ? 'APPLY (will write)' : 'dry run (no changes)'}`);

  const pool = new Pool({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: false }, max: 1 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(
      'SELECT id, display_name, admin_role, status, (password_hash IS NOT NULL) AS has_password FROM users WHERE lower(email) = $1',
      [email]
    );
    if (r.rowCount !== 1) throw new Error(r.rowCount ? 'More than one account uses this email; resolve that first.' : 'No account with this email.');
    const u = r.rows[0];
    console.log(`Found:    ${u.display_name} (id ${u.id}), role=${u.admin_role || 'none'}, status=${u.status}`);
    if (u.admin_role === 'super_admin') throw new Error('This account is already a Super Admin.');
    if (u.status !== 'active') throw new Error(`Account status is ${u.status}; it must be active.`);
    if (!u.has_password) throw new Error('This account has no password (Google sign-in only). Admins sign in with a password.');

    const existing = await client.query(`SELECT COUNT(*)::int AS n FROM users WHERE admin_role = 'super_admin'`);
    console.log(`Existing Super Admins: ${existing.rows[0].n}`);

    if (!apply) {
      await client.query('ROLLBACK');
      console.log('\nDry run complete. Re-run with --apply to grant the role.');
      return;
    }
    await client.query(`UPDATE users SET admin_role = 'super_admin' WHERE id = $1`, [u.id]);
    await client.query(
      `INSERT INTO admin_audit_log (actor_id, actor_role, action, target_type, target_id, reason, details)
       VALUES (NULL, 'system', 'role.grant', 'user', $1, 'Initial Super Admin granted via grant-super-admin.js', $2)`,
      [u.id, JSON.stringify({ before: u.admin_role, after: 'super_admin', via: 'cli' })]
    );
    await client.query('COMMIT');
    console.log('\nDone: Super Admin granted and audited.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Refused:', err.message);
  process.exit(1);
});
