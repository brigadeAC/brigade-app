// Upload links are signed and short-lived (audit BAC-003): a link without a valid
// signature only works for a signed-in request; records keep the plain path.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { startServer, client, ADMIN } from './server.mjs';

let srv; let api; let admin;

const upload = async (token, name = 'release.pdf', type = 'application/pdf', bytes = 64) => {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(bytes).fill(7)], { type }), name);
  const res = await fetch(`${srv.base}/api/integrations/upload`, { method: 'POST', body: fd, headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  return (await res.json()).file_url;
};
const plain = (u) => u.split('?')[0];
// Same scheme as the server, with the test AUTH_SECRET, to build expired links.
const sign = (key, exp) => {
  const sub = createHmac('sha256', 'test-secret').update('files').digest();
  return createHmac('sha256', sub).update(`${key}:${exp}`).digest('base64url');
};

before(async () => {
  srv = await startServer(undefined, { r2: true });
  api = client(srv.base);
  const first = await api.call('POST', 'auth/register', { email: ADMIN.email, password: ADMIN.password, full_name: 'Ada Admin' });
  admin = { token: first.data.token, id: first.data.user.id };
});
after(() => srv?.stop());

test('upload links: signature or sign-in required', async () => {
  const signed = await upload(admin.token);
  assert.match(signed, /\/api\/files\/uploads\/[^?]+\?exp=\d+&sig=[\w-]+$/, 'upload returns a signed link');
  const ok = await fetch(signed);
  assert.equal(ok.status, 200, 'signed link works signed-out');
  assert.equal(ok.headers.get('cache-control'), 'private, max-age=3600', 'shared caches must not keep files');
  assert.equal((await ok.arrayBuffer()).byteLength, 64);

  const bare = plain(signed);
  const denied = await fetch(bare);
  assert.equal(denied.status, 403, 'no signature, not signed in');
  assert.equal(denied.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(bare, { headers: { authorization: `Bearer ${admin.token}` } })).status, 200, 'signed-in request needs no signature');
  assert.equal((await fetch(bare, { headers: { authorization: 'Bearer not-a-token' } })).status, 403, 'bad token');

  const tampered = signed.replace(/sig=([\w-])/, (_, c) => `sig=${c === 'A' ? 'B' : 'A'}`);
  assert.equal((await fetch(tampered)).status, 403, 'tampered signature');
  const key = new URL(signed).pathname.replace('/api/files/', '');
  const otherKey = await upload(admin.token, 'other.pdf');
  const swapped = `${plain(otherKey)}?${new URL(signed).search.slice(1)}`;
  assert.equal((await fetch(swapped)).status, 403, 'signature is tied to one file');
  const past = Math.floor(Date.now() / 1000) - 60;
  assert.equal((await fetch(`${bare}?exp=${past}&sig=${sign(key, past)}`)).status, 403, 'expired link');
  const later = Number(new URL(signed).searchParams.get('exp'));
  assert.equal((await fetch(`${bare}?exp=${later + 3600}&sig=${new URL(signed).searchParams.get('sig')}`)).status, 403, 'expiry cannot be extended');
  const hrs = (later - Date.now() / 1000) / 3600;
  assert.ok(hrs > 11 && hrs <= 13, `link lasts about 12 hours (${hrs})`);
});

test('records store the plain path and return signed links', async () => {
  const signed = await upload(admin.token, 'photo.jpg', 'image/jpeg');
  const signed2 = await upload(admin.token, 'photo2.jpg', 'image/jpeg');
  const c = await api.create('Client', {
    full_name: 'Pat Photo', email: 'pat@example.test', status: 'active',
    medical_release_url: signed, progress: { photos: [signed, { url: signed2 }] },
  }, admin.token);
  assert.ok(c.id, JSON.stringify(c));
  assert.match(c.medical_release_url, /\?exp=\d+&sig=/, 'create response is signed');
  const got = (await api.call('GET', `entities/Client/${c.id}`, undefined, admin.token)).data;
  assert.match(got.medical_release_url, /\?exp=\d+&sig=/);
  assert.match(got.progress.photos[0], /\?exp=\d+&sig=/);
  assert.match(got.progress.photos[1].url, /\?exp=\d+&sig=/);
  assert.equal((await fetch(got.progress.photos[1].url)).status, 200);
  const listed = (await api.list('Client', admin.token)).find((r) => r.id === c.id);
  assert.match(listed.medical_release_url, /\?exp=\d+&sig=/);

  // Saving the signed link back (as screens do) still stores the plain path.
  assert.equal((await api.update('Client', c.id, { ...got, notes: 'edited' }, admin.token)).status, 200);
  const row = dbGet('SELECT data FROM entities WHERE id = ?', c.id);
  assert.ok(row.data.includes(plain(signed)), 'plain path stored');
  assert.ok(!/exp=|sig=/.test(row.data), `no signature stored: ${row.data}`);
});

test('the signed-in user\'s own profile picture comes back signed', async () => {
  const signed = await upload(admin.token, 'me.png', 'image/png');
  assert.equal((await api.call('PUT', 'auth/me', { avatar_url: signed }, admin.token)).status, 200);
  const me = (await api.call('GET', 'auth/me', undefined, admin.token)).data;
  assert.match(me.avatar_url, /\/api\/files\/uploads\/.+\?exp=\d+&sig=/);
  assert.equal((await fetch(me.avatar_url)).status, 200);
  const row = dbGet('SELECT data FROM users WHERE id = ?', admin.id);
  assert.ok(row.data.includes(plain(signed)) && !/exp=|sig=/.test(row.data), 'plain path stored on the user');
});

// Reads the test server's local D1 file directly (read-only).
function dbGet(sql, ...args) {
  const files = readdirSync(srv.dir, { recursive: true }).map(String)
    .filter((f) => f.includes('d1') && f.endsWith('.sqlite') && !f.endsWith('metadata.sqlite'));
  for (const f of files) {
    const db = new DatabaseSync(path.join(srv.dir, f), { readOnly: true });
    try { const r = db.prepare(sql).get(...args); if (r) return r; } catch { /* not this file */ } finally { db.close(); }
  }
  return null;
}
