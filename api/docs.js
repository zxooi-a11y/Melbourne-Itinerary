// Documents (ticket PDFs, confirmations) stored in Neon as bytea.
// GET    /api/docs            -> metadata list for all documents
// GET    /api/docs?id=<uuid>  -> the file itself
// POST   /api/docs            -> { stop_id, filename, mime, data (base64) }
// DELETE /api/docs?id=<uuid>
import { neon } from '@neondatabase/serverless';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STOP = /^(d\d{1,2}-\d{1,2}|c-[a-z0-9]{6,20})$/;
const MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_BYTES = 3 * 1024 * 1024; // base64 body must stay under Vercel's 4.5 MB request limit

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.DATABASE_URL) return res.status(500).json({ error: 'DATABASE_URL is not set' });
  const sql = neon(process.env.DATABASE_URL);
  try {
    const id = typeof req.query.id === 'string' ? req.query.id : null;

    if (req.method === 'GET') {
      if (id) {
        if (!UUID.test(id)) return res.status(400).json({ error: 'bad id' });
        const r = await sql`select filename, mime, encode(data, 'base64') as b64 from documents where id = ${id}::uuid`;
        if (!r.length) return res.status(404).json({ error: 'not found' });
        res.setHeader('Content-Type', r[0].mime);
        res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(r[0].filename)}`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.status(200).send(Buffer.from(r[0].b64, 'base64'));
      }
      const rows = await sql`select id, stop_id, filename, mime, size from documents order by created_at`;
      return res.status(200).json({ rows });
    }

    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      if (!STOP.test(b.stop_id || '')) return res.status(400).json({ error: 'invalid stop' });
      if (!MIMES.has(b.mime)) return res.status(415).json({ error: 'Only PDF or image files are allowed' });
      if (typeof b.data !== 'string' || !b.data) return res.status(400).json({ error: 'no data' });
      const size = Buffer.from(b.data, 'base64').length;
      if (size > MAX_BYTES) return res.status(413).json({ error: 'File is larger than 3 MB' });
      const filename = String(b.filename || 'document').slice(0, 150);
      const r = await sql`
        insert into documents (stop_id, filename, mime, size, data)
        values (${b.stop_id}, ${filename}, ${b.mime}, ${size}, decode(${b.data}::text, 'base64'))
        returning id, stop_id, filename, mime, size`;
      return res.status(200).json({ row: r[0] });
    }

    if (req.method === 'DELETE') {
      if (!id || !UUID.test(id)) return res.status(400).json({ error: 'bad id' });
      await sql`delete from documents where id = ${id}::uuid`;
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: 'method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: 'database error' });
  }
}
