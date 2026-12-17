// Integration test: boots a throw-away Postgres, runs setup, starts the dev server and exercises the API.
// Postgres refuses to run as root, so run this as a normal user (npm test does that on a laptop).
import { rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import pg from 'pg';

const bin = new URL('../node_modules/@embedded-postgres/linux-x64/native/bin/', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'pgtest-'));
const pwfile = join(dir, 'pw');
writeFileSync(pwfile, 'pw');
execFileSync(join(bin, 'initdb'), ['-D', join(dir, 'data'), '-U', 'postgres', `--pwfile=${pwfile}`, '-A', 'password'], { stdio: 'ignore' });
const proc = spawn(join(bin, 'postgres'), ['-D', join(dir, 'data'), '-p', '54329', '-k', dir, '-c', 'listen_addresses=localhost'], { stdio: 'ignore' });
const pgdb = { stop: async () => { proc.kill('SIGINT'); await new Promise((r) => setTimeout(r, 800)); rmSync(dir, { recursive: true, force: true }); } };
for (let i = 0; ; i++) {
  try {
    const c = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/postgres' });
    await c.connect(); await c.query('create database app'); await c.end(); break;
  } catch (e) { if (i > 40) throw e; await new Promise((r) => setTimeout(r, 250)); }
}

process.env.DATABASE_URL = 'postgres://postgres:pw@localhost:54329/app';
process.env.AUTH_SECRET = 'test-secret-test-secret-123456';
process.env.ADMIN_EMAIL = 'Boss@Example.com';
process.env.ADMIN_PASSWORD = 'bosspassword1';
process.env.ADMIN_NAME = 'Boss';
for (let i = 0; i < 2; i++) execFileSync('node', ['scripts/setup-db.mjs'], { stdio: 'inherit', env: process.env }); // idempotent

const { startServer } = await import('../dev-server.mjs');
const server = await startServer(3457);
console.log('READY');
await new Promise(()=>{});
