// Serves the public (pk.*) Mapbox token from an environment variable so it is not committed to git.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json({ mapboxToken: process.env.MAPBOX_TOKEN || null });
}
