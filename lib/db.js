import pg from 'pg';

let pool;

export function connectionString() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

export function db() {
  if (!pool) {
    const cs = connectionString();
    if (!cs) throw new Error('DATABASE_URL is not set');
    pool = new pg.Pool({ connectionString: cs, max: 3, idleTimeoutMillis: 10000 });
    pool.on('error', (e) => console.error('Idle database client error', e.message));
  }
  return pool;
}

export const q = (text, params) => db().query(text, params);

export async function tx(fn) {
  const client = await db().connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    try { await client.query('rollback'); } catch (_) { /* ignore */ }
    throw e;
  } finally {
    client.release();
  }
}
