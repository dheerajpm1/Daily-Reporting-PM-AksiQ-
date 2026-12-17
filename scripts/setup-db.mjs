// Creates the tables and the super admin. Safe to run on every deploy.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const cs = process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!cs) {
  console.warn('[setup-db] No DATABASE_URL found, skipping database setup.');
  process.exit(0);
}

const client = new pg.Client({ connectionString: cs });
await client.connect();
try {
  const sql = readFileSync(fileURLToPath(new URL('../schema.sql', import.meta.url)), 'utf8');
  await client.query(sql);
  console.log('[setup-db] Schema is up to date.');

  const { rows } = await client.query(`select id from users where role = 'admin'`);
  if (rows.length) {
    console.log('[setup-db] Super admin already exists.');
  } else {
    const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD || '';
    const name = (process.env.ADMIN_NAME || 'Super Admin').trim();
    if (!email || password.length < 10) {
      console.warn('[setup-db] No super admin yet. Set ADMIN_EMAIL and ADMIN_PASSWORD (10+ characters) and deploy again.');
    } else {
      await client.query(
        `insert into users (email, name, password_hash, role, must_change_password) values ($1,$2,$3,'admin',false)`,
        [email, name, await bcrypt.hash(password, 11)]);
      console.log(`[setup-db] Super admin created: ${email}`);
    }
  }
} finally {
  await client.end();
}
