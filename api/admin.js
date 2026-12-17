import { handler, HttpError, int, str } from '../lib/http.js';
import { q } from '../lib/db.js';
import { hashPassword, publicUser, requireAdmin, validatePassword } from '../lib/auth.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default handler(async (req, res, body) => {
  const admin = await requireAdmin(req);
  if (req.method === 'GET') {
    const { rows } = await q('select * from users order by role, lower(name)');
    return { users: rows.map(publicUser) };
  }

  switch (body?.action) {
    case 'createUser': {
      const email = str(body.email, 200, 'Email').toLowerCase();
      if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address.');
      const name = str(body.name, 80, 'Name');
      validatePassword(body.password);
      const { rows: exists } = await q('select 1 from users where email = $1', [email]);
      if (exists.length) throw new HttpError(409, 'A user with that email already exists.');
      const { rows } = await q(
        `insert into users (email, name, password_hash, role, must_change_password) values ($1,$2,$3,'member',true) returning *`,
        [email, name, await hashPassword(body.password)]);
      return { user: publicUser(rows[0]) };
    }
    case 'resetPassword': {
      const id = int(body.id, 'User');
      validatePassword(body.password);
      const { rows } = await q(
        `update users set password_hash = $1, must_change_password = $3, token_version = token_version + 1 where id = $2 returning *`,
        [await hashPassword(body.password), id, id !== admin.id]);
      if (!rows[0]) throw new HttpError(404, 'User not found');
      return { user: publicUser(rows[0]) };
    }
    case 'setActive': {
      const id = int(body.id, 'User');
      if (id === admin.id) throw new HttpError(400, 'You cannot disable the super admin account.');
      const { rows } = await q(
        'update users set active = $1, token_version = token_version + 1 where id = $2 returning *', [!!body.active, id]);
      if (!rows[0]) throw new HttpError(404, 'User not found');
      return { user: publicUser(rows[0]) };
    }
    case 'rename': {
      const id = int(body.id, 'User');
      const { rows } = await q('update users set name = $1 where id = $2 returning *', [str(body.name, 80, 'Name'), id]);
      if (!rows[0]) throw new HttpError(404, 'User not found');
      return { user: publicUser(rows[0]) };
    }
    default:
      throw new HttpError(400, 'Unknown action');
  }
});
