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
const server = await startServer(3456);
const base = 'http://localhost:3456';

class Client {
  constructor() { this.cookie = ''; }
  async call(path, body) {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', cookie: this.cookie, origin: base },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => ({})) };
  }
  act(body) { return this.call('/api/act', body); }
  state() { return this.call('/api/state').then((r) => r.json); }
}
const ok = (r, msg) => assert.equal(r.status, 200, `${msg}: ${r.status} ${JSON.stringify(r.json)}`);
const bad = (r, status, msg) => assert.equal(r.status, status, `${msg}: expected ${status}, got ${r.status} ${JSON.stringify(r.json)}`);

try {
  const admin = new Client(), ann = new Client(), bob = new Client(), anon = new Client();

  bad(await anon.call('/api/state'), 401, 'anonymous state');
  bad(await admin.call('/api/auth', { action: 'login', email: 'boss@example.com', password: 'nope' }), 401, 'bad login');
  ok(await admin.call('/api/auth', { action: 'login', email: 'boss@example.com', password: 'bosspassword1' }), 'admin login');

  // admin creates users
  ok(await admin.call('/api/admin', { action: 'createUser', email: 'ann@example.com', name: 'Ann', password: 'temporary-pass-1' }), 'create ann');
  ok(await admin.call('/api/admin', { action: 'createUser', email: 'bob@example.com', name: 'Bob', password: 'temporary-pass-2' }), 'create bob');
  bad(await admin.call('/api/admin', { action: 'createUser', email: 'ann@example.com', name: 'Ann2', password: 'temporary-pass-1' }), 409, 'duplicate user');
  bad(await admin.call('/api/admin', { action: 'createUser', email: 'x@example.com', name: 'X', password: 'short' }), 400, 'short password');

  // members cannot use admin API
  ok(await ann.call('/api/auth', { action: 'login', email: 'ann@example.com', password: 'temporary-pass-1' }), 'ann login');
  assert.equal((await ann.call('/api/auth')).json.me.mustChange, true);
  bad(await ann.call('/api/admin'), 403, 'member admin api');
  ok(await ann.call('/api/auth', { action: 'password', current: 'temporary-pass-1', next: 'ann-new-password' }), 'ann change pw');
  assert.equal((await ann.call('/api/auth')).json.me.mustChange, false);
  ok(await bob.call('/api/auth', { action: 'login', email: 'bob@example.com', password: 'temporary-pass-2' }), 'bob login');

  const me = (c) => c.call('/api/auth').then((r) => r.json.me.id);
  const annId = await me(ann), bobId = await me(bob);

  // Ann: private project
  const p1 = (await ann.act({ action: 'project.create', name: 'Website', color: '#3B82F6' })).json.id;
  const t1 = (await ann.act({ action: 'task.create', projectId: p1, title: 'Draft homepage', due: '2030-01-01T10:00:00Z' })).json.id;
  let s = await bob.state();
  assert.equal(s.projects.length, 0, 'bob cannot see ann private project');
  assert.equal(s.tasks.length, 0);
  bad(await bob.act({ action: 'task.create', projectId: p1, title: 'sneaky' }), 404, 'bob create in private project');
  bad(await bob.act({ action: 'task.update', id: t1, patch: { title: 'hacked' } }), 404, 'bob edit private task');

  // admin sees all
  s = await admin.state();
  assert.equal(s.projects.length, 1);
  assert.equal(s.tasks.length, 1);

  // assignment requires membership
  bad(await ann.act({ action: 'task.update', id: t1, patch: { assigneeId: bobId } }), 400, 'assign non-member');
  ok(await ann.act({ action: 'project.members', id: p1, userIds: [bobId] }), 'share project');
  bad(await bob.act({ action: 'project.members', id: p1, userIds: [] }), 403, 'member cannot manage sharing');
  bad(await bob.act({ action: 'project.update', id: p1, name: 'mine now' }), 403, 'member cannot rename project');
  ok(await ann.act({ action: 'task.update', id: t1, patch: { assigneeId: bobId } }), 'assign bob');

  s = await bob.state();
  assert.equal(s.projects.length, 1, 'bob sees shared project');
  assert.equal(s.tasks[0].assigneeId, bobId);
  ok(await bob.act({ action: 'task.move', id: t1, status: 'doing' }), 'bob moves task');
  ok(await bob.act({ action: 'task.move', id: t1, status: 'done', order: 5 }), 'bob completes task');
  ok(await bob.act({ action: 'task.snooze', id: t1, until: '2030-01-01T00:00:00Z' }), 'snooze');
  ok(await bob.act({ action: 'note.save', day: '2026-12-17', text: 'Bob notes' }), 'note');

  s = await ann.state();
  const evs = s.events.filter((e) => e.taskId === t1).map((e) => `${e.type}:${e.by === annId ? 'ann' : 'bob'}`);
  assert.deepEqual(evs, ['created:ann', 'due:ann', 'assigned:ann', 'moved:bob', 'moved:bob'], 'history with actors');
  assert.equal(s.notes.length, 0, 'ann cannot see bob notes');
  assert.equal(s.tasks[0].snoozeUntil, null, 'snooze is per person');
  assert.equal(s.tasks[0].status, 'done');
  assert.ok(s.tasks[0].completedAt);

  // removing a member unassigns their tasks
  ok(await ann.act({ action: 'project.members', id: p1, userIds: [] }), 'unshare');
  s = await ann.state();
  assert.equal(s.tasks[0].assigneeId, null);
  assert.equal((await bob.state()).projects.length, 0, 'bob loses access');

  // remove/restore keep history
  ok(await ann.act({ action: 'task.remove', id: t1 }), 'remove');
  assert.equal((await ann.state()).tasks[0].deleted, true);
  ok(await ann.act({ action: 'task.restore', id: t1 }), 'restore');
  const types = (await ann.state()).events.filter((e) => e.taskId === t1).map((e) => e.type);
  assert.ok(types.includes('removed') && types.includes('restored'));

  // validation
  bad(await ann.act({ action: 'task.update', id: t1, patch: { status: 'nonsense' } }), 400, 'bad status');
  bad(await ann.act({ action: 'task.create', projectId: p1, title: '   ' }), 400, 'empty title');
  bad(await ann.act({ action: 'nope' }), 400, 'unknown action');
  // CSRF: foreign origin
  const evil = await fetch(base + '/api/act', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: ann.cookie }, body: JSON.stringify({ action: 'project.create', name: 'x' }) });
  assert.equal(evil.status, 403, 'foreign origin blocked');
  const form = await fetch(base + '/api/act', { method: 'POST', headers: { 'content-type': 'text/plain', cookie: ann.cookie }, body: '{}' });
  assert.equal(form.status, 415, 'non-json blocked');

  // disabling a user ends their session; password reset logs them out
  ok(await admin.call('/api/admin', { action: 'setActive', id: bobId, active: false }), 'disable bob');
  bad(await bob.call('/api/state'), 401, 'disabled user session ends');
  bad(await bob.call('/api/auth', { action: 'login', email: 'bob@example.com', password: 'temporary-pass-2' }), 401, 'disabled login');
  ok(await admin.call('/api/admin', { action: 'setActive', id: bobId, active: true }), 'enable bob');
  ok(await admin.call('/api/admin', { action: 'resetPassword', id: bobId, password: 'reset-password-9' }), 'reset bob');
  ok(await bob.call('/api/auth', { action: 'login', email: 'bob@example.com', password: 'reset-password-9' }), 'bob new password');
  bad(await admin.call('/api/admin', { action: 'setActive', id: await me(admin), active: false }), 400, 'cannot disable admin');

  // brute force lock
  for (let i = 0; i < 8; i++) await anon.call('/api/auth', { action: 'login', email: 'bob@example.com', password: 'wrong' + i });
  bad(await anon.call('/api/auth', { action: 'login', email: 'bob@example.com', password: 'reset-password-9' }), 429, 'lockout');

  console.log('\nALL API TESTS PASSED');
} finally {
  server.close();
  await pgdb.stop();
}
process.exit(0);
