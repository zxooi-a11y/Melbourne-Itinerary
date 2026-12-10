// Vercel serverless function: persists itinerary progress in Neon.
// GET  /api/state            -> { rows: [{kind,item_id,done,note}] }
// POST /api/state            -> body { kind, item_id, done?, note? } (upsert)
import { neon } from '@neondatabase/serverless';

const KINDS = new Set(['stop', 'place', 'option', 'photo', 'hide']);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.DATABASE_URL) {
    return res.status(500).json({ error: 'DATABASE_URL is not set' });
  }
  const sql = neon(process.env.DATABASE_URL);
  try {
    if (req.method === 'GET') {
      const rows = await sql`select kind, item_id, done, note from item_state`;
      return res.status(200).json({ rows });
    }
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      if (!KINDS.has(b.kind) || typeof b.item_id !== 'string' || b.item_id.length > 100) {
        return res.status(400).json({ error: 'invalid kind or item_id' });
      }
      const done = typeof b.done === 'boolean' ? b.done : null;
      const note = typeof b.note === 'string' ? b.note.slice(0, b.kind === 'photo' ? 600 : 2000) : null;
      // COALESCE keeps the existing value when a field is not supplied.
      await sql`
        insert into item_state (kind, item_id, done, note)
        values (${b.kind}, ${b.item_id}, coalesce(${done}::boolean, false), coalesce(${note}::text, ''))
        on conflict (kind, item_id) do update set
          done = coalesce(${done}::boolean, item_state.done),
          note = coalesce(${note}::text, item_state.note),
          updated_at = now()`;
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: 'database error' });
  }
}
