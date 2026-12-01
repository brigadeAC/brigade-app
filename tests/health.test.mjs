// /api/health: what uptime monitors and a restore check look at.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, ADMIN } from './server.mjs';

let srv; let api;
before(async () => { srv = await startServer(undefined, { r2: true }); api = client(srv.base); });
after(() => srv?.stop());

test('health: down until the database has accounts, then up, and never shows private details', async () => {
  const empty = await fetch(`${srv.base}/api/health`);
  assert.equal(empty.status, 503);
  const e = await empty.json();
  assert.equal(e.ok, false);
  assert.equal(e.db, true);
  assert.equal(e.has_accounts, false);
  await api.call('POST', 'auth/register', { email: ADMIN.email, password: ADMIN.password, full_name: 'Ada Admin' });
  const up = await fetch(`${srv.base}/api/health`);
  assert.equal(up.status, 200);
  const body = await up.json();
  assert.equal(body.ok, true);
  assert.deepEqual(Object.keys(body).sort(), ['configured', 'db', 'has_accounts', 'ok', 'time']);
});
