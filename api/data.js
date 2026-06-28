const { list, put, get } = require('@vercel/blob');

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

function blobOptions(extra = {}) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  const oidcToken = process.env.VERCEL_OIDC_TOKEN;
  const storeId = process.env.BLOB_STORE_ID;
  return {
    ...extra,
    ...(token ? { token } : {}),
    ...(oidcToken && storeId ? { oidcToken, storeId } : {})
  };
}

async function readJsonBlob() {
  const result = await list(blobOptions({ prefix: KEY, limit: 1 }));
  const blob = result.blobs.find((item) => item.pathname === KEY) || result.blobs[0];
  if (!blob) return DEFAULT_DATA;

  // Compatible Blob privé ET public : on lit côté serveur avec les identifiants Vercel.
  const blobData = await get(KEY, blobOptions({ access: 'private' })).catch(async () => get(blob.url || KEY, blobOptions({ access: 'public' })));
  if (blobData?.stream) {
    const response = new Response(blobData.stream);
    return response.json();
  }

  // Secours pour anciens blobs publics.
  if (blob.url) {
    const response = await fetch(`${blob.url}?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) return DEFAULT_DATA;
    return response.json();
  }
  return DEFAULT_DATA;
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
      return jsonResponse(res, 500, {
        ok: false,
        error: 'Lecture Vercel Blob impossible',
        message: error.message,
        hasBlobToken: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
        hasOidc: Boolean(process.env.VERCEL_OIDC_TOKEN && process.env.BLOB_STORE_ID)
      });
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
      await put(KEY, JSON.stringify(clean), blobOptions({
        access: 'private',
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: 'application/json',
        cacheControlMaxAge: 60
      }));
      return jsonResponse(res, 200, { ok: true, updatedAt: clean.updatedAt });
    } catch (error) {
      return jsonResponse(res, 500, {
        ok: false,
        error: 'Sauvegarde Vercel Blob impossible',
        message: error.message,
        hasBlobToken: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
        hasOidc: Boolean(process.env.VERCEL_OIDC_TOKEN && process.env.BLOB_STORE_ID)
      });
    }
  }

  return jsonResponse(res, 405, { ok: false, error: 'Méthode non autorisée' });
};
