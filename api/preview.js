// Finds a representative photo for a place: the official site's og:image, else Wikipedia's lead image (non-food places only).
// GET /api/preview?name=...&url=...&tag=...  -> { img: string|null }
const UA = 'Mozilla/5.0 (compatible; MelbourneItinerary/1.0)';
const NOWIKI = new Set(['Bakery', 'Cafe', 'Restaurant']);

async function get(url, ms = 6000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': UA, Accept: 'text/html,application/json' }, redirect: 'follow' }); }
  finally { clearTimeout(t); }
}

async function ogImage(site) {
  try {
    const u = new URL(site);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const r = await get(u.href);
    if (!r.ok) return null;
    const html = (await r.text()).slice(0, 200000);
    const tags = html.match(/<meta[^>]+>/gi) || [];
    for (const key of ['og:image', 'twitter:image']) {
      for (const m of tags) {
        if (new RegExp(`(property|name)=["']${key}(:secure_url)?["']`, 'i').test(m)) {
          const c = m.match(/content=["']([^"']+)["']/i);
          if (c) {
            const href = new URL(c[1].replace(/&amp;/g, '&'), r.url).href.replace(/^http:/, 'https:');
            if (/logo|favicon|icon|placeholder/i.test(href.split('?')[0])) continue; // want a photo, not a logo
            return href;
          }
        }
      }
    }
  } catch {}
  return null;
}

async function wikiImage(name) {
  try {
    const q = encodeURIComponent(name + ' Melbourne');
    const r = await get(`https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${q}&gsrlimit=1&prop=pageimages&piprop=thumbnail&pithumbsize=700&format=json&origin=*`);
    const j = await r.json();
    const p = Object.values(j.query?.pages || {})[0];
    return p?.thumbnail?.source || null;
  } catch {}
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, s-maxage=604800, max-age=86400');
  const name = typeof req.query.name === 'string' ? req.query.name.slice(0, 120) : '';
  const url = typeof req.query.url === 'string' ? req.query.url : '';
  const tag = typeof req.query.tag === 'string' ? req.query.tag : '';
  if (!name) return res.status(400).json({ error: 'name required' });
  let img = url ? await ogImage(url) : null;
  if (!img && !NOWIKI.has(tag)) img = await wikiImage(name);
  res.status(200).json({ img });
}
