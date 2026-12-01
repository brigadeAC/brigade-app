// Fixes from the Dec 2026 code audit (AUDIT-REPORT BAC-002..006).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, tokenOf, ADMIN } from './server.mjs';

let srv; let api; let admin; let coach; const m = {};

async function member(key, name) {
  const c = await api.create('Client', { full_name: name, email: `${key}@example.test`, status: 'active' }, coach.token);
  const inv = await api.fn('createInvite', { client_id: c.id }, coach.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: name, password: 'member-pass-1' });
  m[key] = { token: reg.data.token, id: reg.data.user.id, client: c };
}
const upload = (token, name, type, bytes = 10) => {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(bytes)], { type }), name);
  return fetch(`${srv.base}/api/integrations/upload`, { method: 'POST', body: fd, headers: { authorization: `Bearer ${token}` } });
};

before(async () => {
  srv = await startServer(undefined, { r2: true });
  api = client(srv.base);
  const first = await api.call('POST', 'auth/register', { email: ADMIN.email, password: ADMIN.password, full_name: 'Ada Admin' });
  admin = { token: first.data.token, id: first.data.user.id };
  const inv = await api.fn('createInvite', { email: 'coach@example.test', full_name: 'Cody Coach' }, admin.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: 'Cody Coach', password: 'coach-pass-1' });
  coach = { token: reg.data.token, id: reg.data.user.id };
  await member('alice', 'Alice Ames');
  await member('bob', 'Bob Burke');
});
after(() => srv?.stop());

test('members cannot send notifications, only mark their own read', async () => {
  const forged = await api.call('POST', 'entities/Notification', { user_id: coach.id, title: 'Account warning', message: 'x', link: '/Settings' }, m.alice.token);
  assert.equal(forged.status, 403);
  const n = await api.create('Notification', { user_id: m.alice.id, title: 'Hi', message: 'From the gym', link: 'Home' }, coach.token);
  assert.equal((await api.update('Notification', n.id, { read: true }, m.alice.token)).status, 200);
  assert.equal((await api.update('Notification', n.id, { link: 'https://evil.example' }, m.alice.token)).status, 403);
});

test('members cannot point records at another login', async () => {
  const r = await api.call('POST', 'entities/HabitLog', { user_id: m.bob.id, client_user_id: m.bob.id, date: '2026-12-01' }, m.alice.token);
  assert.equal(r.status, 403);
  const ok = await api.call('POST', 'entities/HabitLog', { client_user_id: m.alice.id, client_id: m.alice.client.id, date: '2026-12-01' }, m.alice.token);
  assert.equal(ok.status, 200);
});

test('uploads: only photos, video and documents, with size caps', async () => {
  assert.equal((await upload(m.alice.token, 'x.html', 'text/html')).status, 415);
  assert.equal((await upload(m.alice.token, 'x.svg', 'application/x-msdownload')).status, 415);
  assert.equal((await upload(m.alice.token, 'big.jpg', 'image/jpeg', 26 * 1048576)).status, 413);
  const ok = await upload(m.alice.token, 'pic.jpg', 'image/jpeg');
  assert.equal(ok.status, 200);
  assert.match((await ok.json()).file_url, /\/api\/files\/uploads\//);
});

test('AI endpoint: no outside fetches, size limits', async () => {
  const long = await api.call('POST', 'integrations/llm', { prompt: 'x'.repeat(40001) }, m.alice.token);
  assert.equal(long.status, 413);
  const outside = await api.call('POST', 'integrations/llm', { prompt: 'what is this', file_url: 'http://169.254.169.254/latest/meta-data' }, m.alice.token);
  assert.equal(outside.status, 200);
  assert.match(JSON.stringify(outside.data), /Could not read the image/);
});

test('contact form keeps only its fields and needs an email and message', async () => {
  assert.equal((await api.fn('submitContact', { name: 'X', message: 'hi' })).success, false);
  assert.equal((await api.fn('submitContact', { name: 'X', email: 'x@example.test', message: 'hi', role: 'admin', junk: 'y'.repeat(9000) })).success, true);
  const rows = await api.list('ContactMessage', admin.token);
  const last = rows.find((r) => r.email === 'x@example.test');
  assert.ok(last);
  assert.equal(last.role, undefined);
  assert.equal(last.junk, undefined);
});
