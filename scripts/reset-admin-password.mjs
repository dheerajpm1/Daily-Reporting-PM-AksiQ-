// Recovery tool if the super admin forgets their password.
// Usage: DATABASE_URL=... NEW_PASSWORD='a long new password' node scripts/reset-admin-password.mjs
import pg from 'pg';
import bcrypt from 'bcryptjs';

const cs = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL;
const pw = process.env.NEW_PASSWORD || '';
if (!cs || pw.length < 10) { console.error('Set DATABASE_URL and NEW_PASSWORD (10+ characters).'); process.exit(1); }
const c = new pg.Client({ connectionString: cs });
await c.connect();
const { rowCount } = await c.query(
  `update users set password_hash = $1, token_version = token_version + 1, must_change_password = false where role = 'admin'`,
  [await bcrypt.hash(pw, 11)]);
await c.end();
console.log(rowCount ? 'Super admin password reset.' : 'No super admin found.');
