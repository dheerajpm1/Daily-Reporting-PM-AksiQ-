import { handler, HttpError, str } from '../lib/http.js';
import { q } from '../lib/db.js';
import {
  checkPassword, currentUser, dummyCompare, endSession, hashPassword,
  publicUser, requireUser, startSession, validatePassword,
} from '../lib/auth.js';

const MAX_FAILS = 8;

export default handler(async (req, res, body) => {
  if (req.method === 'GET') {
    const u = await currentUser(req);
    if (!u) throw new HttpError(401, 'Not signed in.');
    return { me: publicUser(u) };
  }

  switch (body?.action) {
    case 'login': {
      const email = str(body.email, 200, 'Email').toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      const { rows: fails } = await q(
        `select count(*)::int as n from login_attempts where email = $1 and at > now() - interval '15 minutes'`, [email]);
      if (fails[0].n >= MAX_FAILS) throw new HttpError(429, 'Too many failed attempts. Try again in 15 minutes.');
      const { rows } = await q('select * from users where email = $1', [email]);
      const u = rows[0];
      let ok = false;
      if (u) ok = await checkPassword(password, u.password_hash); else await dummyCompare(password);
      if (!ok || !u.active) {
        await q('insert into login_attempts (email) values ($1)', [email]);
        await q(`delete from login_attempts where at < now() - interval '1 day'`);
        throw new HttpError(401, !ok ? 'Wrong email or password.' : 'This account is disabled. Ask the super admin.');
      }
      await q('delete from login_attempts where email = $1', [email]);
      await startSession(res, u, req);
      return { me: publicUser(u) };
    }
    case 'logout': {
      endSession(res);
      return { ok: true };
    }
    case 'password': {
      const u = await requireUser(req);
      if (!(await checkPassword(String(body.current || ''), u.password_hash))) throw new HttpError(400, 'Current password is wrong.');
      validatePassword(body.next);
      if (body.next === body.current) throw new HttpError(400, 'Choose a different password.');
      const { rows } = await q(
        `update users set password_hash = $1, must_change_password = false, token_version = token_version + 1 where id = $2 returning *`,
        [await hashPassword(body.next), u.id]);
      await startSession(res, rows[0], req); // other devices are signed out
      return { me: publicUser(rows[0]) };
    }
    default:
      throw new HttpError(400, 'Unknown action');
  }
});
