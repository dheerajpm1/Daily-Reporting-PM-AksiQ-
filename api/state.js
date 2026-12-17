import { handler } from '../lib/http.js';
import { requireUser } from '../lib/auth.js';
import { buildState } from '../lib/state.js';

export default handler(async (req) => buildState(await requireUser(req)));
