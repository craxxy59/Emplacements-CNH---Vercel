const { list, put } = require('@vercel/blob');

const DEFAULT_DATA = { boats: [], profiles: [] };
const KEY = 'cnh-marina-data/main.json';

function jsonResponse(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type');
  res.end(JSON.stringify(body));
}

async function readJsonBlob() {
  try {
    const result = await list({ prefix: KEY, limit: 1 });
    const blob = result.blobs.find((item) => item.pathname === KEY) || result.blobs[0];
    if (!blob?.url) return DEFAULT_DATA;
    const response = await fetch(`${blob.url}?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) return DEFAULT_DATA;
    return response.json();
  } catch (error) {
    return DEFAULT_DATA;
  }
}

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return jsonResponse(res, 200, { ok: true });

  if (req.method === 'GET') {
    try {
      const saved = await readJsonBlob();
      return jsonResponse(res, 200, {
        boats: Array.isArray(saved?.boats) ? saved.boats : [],
        profiles: Array.isArray(saved?.profiles) ? saved.profiles : []
      });
    } catch (error) {
      return jsonResponse(res, 500, { ok: false, error: 'Lecture Vercel Blob impossible', message: error.message });
    }
  }

  if (req.method === 'POST') {
    try {
      const data = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const clean = {
        boats: Array.isArray(data.boats) ? data.boats : [],
        profiles: Array.isArray(data.profiles) ? data.profiles : [],
        updatedAt: new Date().toISOString()
      };
      await put(KEY, JSON.stringify(clean), {
        access: 'public',
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: 'application/json',
        cacheControlMaxAge: 60
      });
      return jsonResponse(res, 200, { ok: true, updatedAt: clean.updatedAt });
    } catch (error) {
      return jsonResponse(res, 500, { ok: false, error: 'Sauvegarde Vercel Blob impossible', message: error.message });
    }
  }

  return jsonResponse(res, 405, { ok: false, error: 'Méthode non autorisée' });
};
