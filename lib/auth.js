import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { q } from './db.js';
import { HttpError } from './http.js';

const COOKIE = 'sid';
const MAX_AGE = 60 * 60 * 24 * 14;

function key() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error('AUTH_SECRET must be set to a random string of at least 16 characters');
  return new TextEncoder().encode(s);
}

export const hashPassword = (pw) => bcrypt.hash(pw, 11);
export const checkPassword = (pw, hash) => bcrypt.compare(pw, hash);
// Used so a missing account takes as long to reject as a wrong password.
let dummy;
export async function dummyCompare(pw) {
  dummy ||= bcrypt.hash('not-a-real-password', 11);
  await bcrypt.compare(String(pw), await dummy);
}

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10) throw new HttpError(400, 'Password must be at least 10 characters.');
  if (pw.length > 200) throw new HttpError(400, 'Password is too long.');
}

export async function startSession(res, user, req) {
  const token = await new SignJWT({ uid: user.id, tv: user.token_version })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(key());
  const secure = process.env.VERCEL || String(req.headers['x-forwarded-proto'] || '').includes('https');
  res.setHeader('set-cookie', `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${MAX_AGE}${secure ? '; Secure' : ''}`);
}

export function endSession(res) {
  res.setHeader('set-cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

function cookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** Returns the signed-in, active user row or null. */
export async function currentUser(req) {
  const token = cookie(req, COOKIE);
  if (!token) return null;
  let payload;
  try { ({ payload } = await jwtVerify(token, key(), { algorithms: ['HS256'] })); } catch { return null; }
  const { rows } = await q('select * from users where id = $1', [payload.uid]);
  const u = rows[0];
  if (!u || !u.active || u.token_version !== payload.tv) return null;
  return u;
}

export async function requireUser(req) {
  const u = await currentUser(req);
  if (!u) throw new HttpError(401, 'Please sign in.');
  return u;
}

export async function requireAdmin(req) {
  const u = await requireUser(req);
  if (u.role !== 'admin') throw new HttpError(403, 'Only the super admin can do that.');
  return u;
}

export const publicUser = (u) => ({
  id: String(u.id), name: u.name, email: u.email, role: u.role,
  active: u.active, mustChange: u.must_change_password,
});
