// Custom stops added by the user + per-day ordering of stops.
// GET    /api/plan                       -> { custom: [...], order: { dayId: [stopIds] } }
// POST   /api/plan {action:'add', stop}  -> { row }
// POST   /api/plan {action:'order', day_id, ids}
// DELETE /api/plan?id=c-xxxx             -> removes a custom stop (and its documents / state)
import { neon } from '@neondatabase/serverless';
import { randomUUID } from 'node:crypto';

const DAY = /^d\d{1,2}$/;
const STOP = /^(d\d{1,2}-\d{1,2}|c-[a-z0-9]{6,20})$/;
const CUSTOM = /^c-[a-z0-9]{6,20}$/;
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? v : null);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.DATABASE_URL) return res.status(500).json({ error: 'DATABASE_URL is not set' });
  const sql = neon(process.env.DATABASE_URL);
  try {
    if (req.method === 'GET') {
      const custom = await sql`select id, day_id, title, time, address, lat, lng, notes from custom_stops order by created_at`;
      const ord = await sql`select day_id, ids from stop_order`;
      const order = {};
      ord.forEach((r) => (order[r.day_id] = r.ids));
      return res.status(200).json({ custom, order });
    }

    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};

      if (b.action === 'add') {
        const s = b.stop || {};
        if (!DAY.test(s.day_id || '')) return res.status(400).json({ error: 'invalid day' });
        const title = str(s.title, 120);
        if (!title) return res.status(400).json({ error: 'title required' });
        const id = 'c-' + randomUUID().replace(/-/g, '').slice(0, 10);
        const lat = num(s.lat, -90, 90), lng = num(s.lng, -180, 180);
        const rows = await sql`
          insert into custom_stops (id, day_id, title, time, address, lat, lng, notes)
          values (${id}, ${s.day_id}, ${title}, ${str(s.time, 40)}, ${str(s.address, 200)}, ${lat}::double precision, ${lng}::double precision, ${str(s.notes, 500)})
          returning id, day_id, title, time, address, lat, lng, notes`;
        // If this day already has a saved order, append the new stop to it.
        await sql`update stop_order set ids = ids || to_jsonb(${id}::text), updated_at = now() where day_id = ${s.day_id}`;
        return res.status(200).json({ row: rows[0] });
      }

      if (b.action === 'order') {
        if (!DAY.test(b.day_id || '') || !Array.isArray(b.ids) || b.ids.length > 60 || !b.ids.every((x) => STOP.test(x))) {
          return res.status(400).json({ error: 'invalid order' });
        }
        await sql`
          insert into stop_order (day_id, ids) values (${b.day_id}, ${JSON.stringify(b.ids)}::jsonb)
          on conflict (day_id) do update set ids = excluded.ids, updated_at = now()`;
        return res.status(200).json({ ok: true });
      }
      return res.status(400).json({ error: 'unknown action' });
    }

    if (req.method === 'DELETE') {
      const id = typeof req.query.id === 'string' ? req.query.id : '';
      if (!CUSTOM.test(id)) return res.status(400).json({ error: 'bad id' });
      await sql`delete from documents where stop_id = ${id}`;
      await sql`delete from item_state where kind = 'stop' and item_id = ${id}`;
      await sql`update stop_order set ids = coalesce((select jsonb_agg(x) from jsonb_array_elements(ids) x where x <> to_jsonb(${id}::text)), '[]'::jsonb)`;
      await sql`delete from custom_stops where id = ${id}`;
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: 'method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: 'database error' });
  }
}
