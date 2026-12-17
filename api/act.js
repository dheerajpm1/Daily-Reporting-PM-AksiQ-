import { handler, HttpError } from '../lib/http.js';
import { requireUser } from '../lib/auth.js';
import { runAction } from '../lib/actions.js';

export default handler(async (req, res, body) => {
  const user = await requireUser(req);
  if (typeof body?.action !== 'string') throw new HttpError(400, 'Missing action');
  return runAction(user, body);
});
