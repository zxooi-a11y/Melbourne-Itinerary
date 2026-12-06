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

// Free storefront photos: find the venue's review page (Broadsheet / Time Out / Concrete Playground) and use its lead photo.
const REVIEW_SITES = /^(www\.)?(broadsheet\.com\.au|timeout\.com|concreteplayground\.com|theurbanlist\.com|whatson\.melbourne\.vic\.gov\.au)$/;
async function reviewPhoto(name, addr) {
  try {
    const q = encodeURIComponent(`${name} Melbourne ${addr.split(',')[0]} broadsheet OR timeout OR concreteplayground`);
    const r = await get(`https://html.duckduckgo.com/html/?q=${q}`, 7000);
    const html = await r.text();
    const hits = [...html.matchAll(/href="[^"]*uddg=([^"&]+)/g)].map((m) => decodeURIComponent(m[1]));
    for (const h of hits.slice(0, 8)) {
      let u; try { u = new URL(h); } catch { continue; }
      if (!REVIEW_SITES.test(u.hostname)) continue;
      const img = await ogImage(u.href);
      if (img) return img;
    }
  } catch {}
  return null;
}

// Google Places (New): first photo of the matching place. Needs GOOGLE_MAPS_API_KEY (Places API (New) enabled).
async function googlePhoto(query) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  try {
    const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.photos' },
      body: JSON.stringify({ textQuery: query, maxResultCount: 1 }),
    });
    const ph = (await r.json()).places?.[0]?.photos?.[0]?.name;
    if (!ph) return null;
    const m = await fetch(`https://places.googleapis.com/v1/${ph}/media?maxWidthPx=600&skipHttpRedirect=true`, { headers: { 'X-Goog-Api-Key': key } });
    return (await m.json()).photoUri || null;
  } catch {}
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, s-maxage=604800, max-age=86400');
  const name = typeof req.query.name === 'string' ? req.query.name.slice(0, 120) : '';
  const url = typeof req.query.url === 'string' ? req.query.url : '';
  const tag = typeof req.query.tag === 'string' ? req.query.tag : '';
  if (!name) return res.status(400).json({ error: 'name required' });
  const addr = typeof req.query.addr === 'string' ? req.query.addr.slice(0, 200) : '';
  let img = await googlePhoto(`${name}, ${addr}`.replace(/\s*\(.*?\)\s*/g, ' '));
  if (!img && url) img = await ogImage(url);
  if (!img && NOWIKI.has(tag)) img = await reviewPhoto(name.replace(/\s*\(.*?\)\s*/g, ' '), addr);
  if (!img && !NOWIKI.has(tag)) img = await wikiImage(name);
  if (!img) res.setHeader('Cache-Control', 'public, s-maxage=60');
  res.status(200).json({ img });
}
