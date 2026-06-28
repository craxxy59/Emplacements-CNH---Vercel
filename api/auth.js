const crypto = require('crypto');
const { list, put, get } = require('@vercel/blob');

const KEY = 'cnh-marina-auth/password-record.json';
const DEFAULT_HASHES = {
  readonly: '273ab832692e54bed7d1f368383fbce7ab6ed96d7483b1a043c4d129aea373e4',
  manager: '7ca7991ff7b32be24a58293e79e479b50089e87e140084bb861ff28d32d4aaeb',
  admin: 'cd057980c403b7ab2f03e22c1557e518270031a81487a6117acc19611dd72b6b'
};
const DEFAULT_PASSWORDS = { readonly: 'CNH', manager: 'CNH2026', admin: 'CNH@rdelot' };
const DEBUG_HASH = 'c8104025419867191ab0ee142df9195d21d07675da50d9afe3e6f24d60104575';

function jsonResponse(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'POST,OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type,authorization');
  res.end(JSON.stringify(body));
}
function sha256(value) { return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex'); }
function getSecret() { return process.env.CNH_AUTH_SECRET || process.env.BLOB_READ_WRITE_TOKEN || 'cnh-vercel-dev-secret'; }
function getEncryptionKey() { return crypto.createHash('sha256').update(getSecret(), 'utf8').digest(); }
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
function encryptText(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(value || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}
function decryptText(value) {
  if (!value || typeof value !== 'string' || value.split('.').length !== 3) return '';
  const [ivB64, tagB64, encryptedB64] = value.split('.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(encryptedB64, 'base64')), decipher.final()]);
  return decrypted.toString('utf8');
}
function sign(payload) { return crypto.createHmac('sha256', getSecret()).update(payload).digest('hex'); }
function createToken(role) {
  const payload = Buffer.from(JSON.stringify({ role, iat: Date.now() })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}
function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, signature] = token.split('.');
  if (sign(payload) !== signature) return null;
  try { const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); return parsed.role ? parsed : null; } catch (_) { return null; }
}
async function readJsonBlob() {
  try {
    const result = await list(blobOptions({ prefix: KEY, limit: 1 }));
    const blob = result.blobs.find((item) => item.pathname === KEY) || result.blobs[0];
    if (!blob) return null;

    const blobData = await get(KEY, blobOptions({ access: 'private' })).catch(async () => get(blob.url || KEY, blobOptions({ access: 'public' })));
    if (blobData?.stream) {
      const response = new Response(blobData.stream);
      return response.json();
    }

    if (blob.url) {
      const response = await fetch(`${blob.url}?t=${Date.now()}`, { cache: 'no-store' });
      if (!response.ok) return null;
      return response.json();
    }
    return null;
  } catch (error) {
    // Si Vercel Blob est vide ou pas encore prêt, on revient aux mots de passe par défaut.
    return null;
  }
}
function buildRecordFromPasswords(passwords) {
  return {
    version: 2,
    hashes: { readonly: sha256(passwords.readonly), manager: sha256(passwords.manager), admin: sha256(passwords.admin) },
    encrypted: { readonly: encryptText(passwords.readonly), manager: encryptText(passwords.manager), admin: encryptText(passwords.admin) },
    updatedAt: new Date().toISOString()
  };
}
function decryptPasswords(record) {
  return { readonly: decryptText(record?.encrypted?.readonly), manager: decryptText(record?.encrypted?.manager), admin: decryptText(record?.encrypted?.admin) };
}
async function getPasswordRecord() {
  const saved = await readJsonBlob();
  if (saved?.hashes) {
    const passwords = decryptPasswords(saved);
    return {
      hashes: {
        readonly: saved.hashes.readonly || DEFAULT_HASHES.readonly,
        manager: saved.hashes.manager || DEFAULT_HASHES.manager,
        admin: saved.hashes.admin || DEFAULT_HASHES.admin
      },
      passwords: {
        readonly: passwords.readonly || (saved.hashes.readonly === DEFAULT_HASHES.readonly ? DEFAULT_PASSWORDS.readonly : ''),
        manager: passwords.manager || (saved.hashes.manager === DEFAULT_HASHES.manager ? DEFAULT_PASSWORDS.manager : ''),
        admin: passwords.admin || (saved.hashes.admin === DEFAULT_HASHES.admin ? DEFAULT_PASSWORDS.admin : '')
      }
    };
  }
  return { hashes: { ...DEFAULT_HASHES }, passwords: { ...DEFAULT_PASSWORDS } };
}
async function savePasswordRecordFromPasswords(passwords) {
  await put(KEY, JSON.stringify(buildRecordFromPasswords(passwords)), blobOptions({
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/json',
    cacheControlMaxAge: 60
  }));
}
function assertAdmin(token) { const auth = verifyToken(token); return auth && ['admin', 'debug'].includes(auth.role) ? auth : null; }

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return jsonResponse(res, 200, { ok: true });
  if (req.method !== 'POST') return jsonResponse(res, 405, { ok: false, error: 'Méthode non autorisée' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

  if (body.action === 'login') {
    const hash = sha256(body.password || '');
    const record = await getPasswordRecord();
    if (hash === DEBUG_HASH) return jsonResponse(res, 200, { ok: true, user: { name: 'Debug / Super admin', role: 'debug' }, token: createToken('debug') });
    if (hash === record.hashes.readonly) return jsonResponse(res, 200, { ok: true, user: { name: 'Consultation CNH', role: 'lecture' }, token: createToken('lecture') });
    if (hash === record.hashes.manager) return jsonResponse(res, 200, { ok: true, user: { name: 'Modification CNH', role: 'manager' }, token: createToken('manager') });
    if (hash === record.hashes.admin) return jsonResponse(res, 200, { ok: true, user: { name: 'Administration CNH', role: 'admin' }, token: createToken('admin') });
    return jsonResponse(res, 401, { ok: false, error: 'Mot de passe incorrect' });
  }

  if (body.action === 'get-passwords') {
    if (!assertAdmin(body.token || req.headers.authorization?.replace(/^Bearer\s+/i, ''))) return jsonResponse(res, 403, { ok: false, error: 'Accès administrateur requis' });
    const record = await getPasswordRecord();
    return jsonResponse(res, 200, { ok: true, passwords: record.passwords });
  }

  if (body.action === 'update-passwords') {
    if (!assertAdmin(body.token || req.headers.authorization?.replace(/^Bearer\s+/i, ''))) return jsonResponse(res, 403, { ok: false, error: 'Accès administrateur requis' });
    const current = await getPasswordRecord();
    const passwords = {
      readonly: String(body.passwords?.readonly || '').trim() || current.passwords.readonly,
      manager: String(body.passwords?.manager || '').trim() || current.passwords.manager,
      admin: String(body.passwords?.admin || '').trim() || current.passwords.admin
    };
    if (!passwords.readonly || !passwords.manager || !passwords.admin) return jsonResponse(res, 400, { ok: false, error: 'Renseigne les 3 mots de passe une fois.' });
    if (passwords.readonly.length < 3 || passwords.manager.length < 3 || passwords.admin.length < 4) return jsonResponse(res, 400, { ok: false, error: 'Les mots de passe sont trop courts' });
    const hashes = { readonly: sha256(passwords.readonly), manager: sha256(passwords.manager), admin: sha256(passwords.admin) };
    if (new Set([hashes.readonly, hashes.manager, hashes.admin, DEBUG_HASH]).size < 4) return jsonResponse(res, 400, { ok: false, error: 'Les mots de passe doivent être différents du debug et entre eux' });
    await savePasswordRecordFromPasswords(passwords);
    return jsonResponse(res, 200, { ok: true, passwords });
  }
  return jsonResponse(res, 400, { ok: false, error: 'Action inconnue' });
};
