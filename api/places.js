// Places you add yourself (shown alongside the built-in places).
// GET    /api/places            -> { rows: [...] }
// POST   /api/places            -> { name, address?, tag?, description?, url?, lat?, lng? }
// PUT    /api/places            -> { id, name, address?, tag?, description?, url?, lat?, lng? }
// DELETE /api/places?id=p-xxxx  -> removes the place (and its saved stamp/photo)
import { neon } from '@neondatabase/serverless';
import { randomUUID } from 'node:crypto';

const ID = /^p-[a-z0-9]{6,20}$/;
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? v : null);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.DATABASE_URL) return res.status(500).json({ error: 'DATABASE_URL is not set' });
  const sql = neon(process.env.DATABASE_URL);
  try {
    await sql`create table if not exists custom_places (
      id text primary key, name text not null unique, address text not null default '', tag text not null default 'Other',
      description text not null default '', url text not null default '', lat double precision, lng double precision,
      created_at timestamptz not null default now())`;

    if (req.method === 'GET') {
      const rows = await sql`select id, name, address, tag, description, url, lat, lng from custom_places order by created_at`;
      return res.status(200).json({ rows });
    }

    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const name = str(b.name, 120);
      if (!name) return res.status(400).json({ error: 'name required' });
      let url = str(b.url, 400);
      if (url && !/^https?:\/\/\S+$/i.test(url)) return res.status(400).json({ error: 'link must start with http(s)://' });
      const id = 'p-' + randomUUID().replace(/-/g, '').slice(0, 10);
      const lat = num(b.lat, -90, 90), lng = num(b.lng, -180, 180);
      try {
        const rows = await sql`
          insert into custom_places (id, name, address, tag, description, url, lat, lng)
          values (${id}, ${name}, ${str(b.address, 200)}, ${str(b.tag, 40) || 'Other'}, ${str(b.description, 300)}, ${url}, ${lat}::double precision, ${lng}::double precision)
          returning id, name, address, tag, description, url, lat, lng`;
        return res.status(200).json({ row: rows[0] });
      } catch (e) {
        if (String(e?.message || '').includes('unique')) return res.status(409).json({ error: 'A place with that name already exists' });
        throw e;
      }
    }

    if (req.method === 'PUT') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      if (!ID.test(b.id || '')) return res.status(400).json({ error: 'bad id' });
      const name = str(b.name, 120);
      if (!name) return res.status(400).json({ error: 'name required' });
      const url = str(b.url, 400);
      if (url && !/^https?:\/\/\S+$/i.test(url)) return res.status(400).json({ error: 'link must start with http(s)://' });
      const old = await sql`select name from custom_places where id = ${b.id}`;
      if (!old.length) return res.status(404).json({ error: 'not found' });
      const lat = num(b.lat, -90, 90), lng = num(b.lng, -180, 180);
      try {
        const rows = await sql`
          update custom_places set name = ${name}, address = ${str(b.address, 200)}, tag = ${str(b.tag, 40) || 'Other'},
            description = ${str(b.description, 300)}, url = ${url}, lat = ${lat}::double precision, lng = ${lng}::double precision
          where id = ${b.id}
          returning id, name, address, tag, description, url, lat, lng`;
        if (old[0].name !== name) {
          await sql`update item_state set item_id = ${name} where kind in ('place','photo') and item_id = ${old[0].name}`;
        }
        return res.status(200).json({ row: rows[0] });
      } catch (e) {
        if (String(e?.message || '').includes('unique')) return res.status(409).json({ error: 'A place with that name already exists' });
        throw e;
      }
    }

    if (req.method === 'DELETE') {
      const id = typeof req.query.id === 'string' ? req.query.id : '';
      if (!ID.test(id)) return res.status(400).json({ error: 'bad id' });
      const r = await sql`delete from custom_places where id = ${id} returning name`;
      if (r.length) {
        await sql`delete from item_state where kind in ('place','photo') and item_id = ${r[0].name}`;
      }
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, POST, PUT, DELETE');
    return res.status(405).json({ error: 'method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: 'database error' });
  }
}
