export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { throw new HttpError(400, 'Invalid JSON'); } }
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 200_000) throw new HttpError(413, 'Request too large');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

/** Wrap an API function. fn(req, res, body) returns the JSON to send. */
export function handler(fn) {
  return async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
      let body = null;
      if (req.method === 'POST') {
        const origin = req.headers.origin;
        if (origin) {
          let host = '';
          try { host = new URL(origin).host; } catch { /* bad origin */ }
          if (host !== req.headers.host) throw new HttpError(403, 'Request blocked: origin mismatch');
        }
        if (!String(req.headers['content-type'] || '').includes('application/json')) throw new HttpError(415, 'JSON required');
        body = await readBody(req);
      }
      const out = await fn(req, res, body);
      if (!res.writableEnded) sendJson(res, 200, out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
      console.error(e);
      sendJson(res, 500, { error: 'Something went wrong on the server.' });
    }
  };
}

export const str = (v, max, name) => {
  if (typeof v !== 'string') throw new HttpError(400, `${name} is required`);
  const s = v.trim();
  if (!s) throw new HttpError(400, `${name} is required`);
  if (s.length > max) throw new HttpError(400, `${name} is too long`);
  return s;
};
export const optStr = (v, max, name) => {
  if (v == null) return '';
  if (typeof v !== 'string') throw new HttpError(400, `${name} must be text`);
  if (v.length > max) throw new HttpError(400, `${name} is too long`);
  return v;
};
export const int = (v, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0 || n > 2_000_000_000) throw new HttpError(400, `${name} is invalid`);
  return n;
};
