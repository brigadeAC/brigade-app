// Starts the real API on a throwaway local database. Nothing here can reach
// production: own temp folder, own secrets, no AI binding, no --remote.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, symlinkSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';

const ROOT = path.resolve(import.meta.dirname, '..');
export const CRON_SECRET = 'test-cron-secret';
export const ADMIN = { email: 'admin@example.test', password: 'admin-pass-1' };

// A free local port, so several test runs can go at once.
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

// The local-only wrangler config the test server (and localSql) use.
function writeConfig(dir, r2 = false) {
  const flags = /"compatibility_date":\s*"([^"]+)"/.exec(readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8'));
  writeFileSync(path.join(dir, 'wrangler.jsonc'), JSON.stringify({
    name: 'brigade-test', compatibility_date: flags[1], compatibility_flags: ['nodejs_compat'], pages_build_output_dir: './dist',
    d1_databases: [{ binding: 'DB', database_name: 'brigade-test', database_id: '00000000-0000-0000-0000-000000000000' }],
    ...(r2 ? { r2_buckets: [{ binding: 'FILES', bucket_name: 'brigade-test-files' }] } : {}),
  }));
}

// startServer(port?, { vars, r2, state }?) — r2: true gives the API a local file store (env.FILES).
// state: a folder of your own for the local database, so a later
// startServer(..., { state }) boots a fresh process on the same data (stop() leaves it).
// vars are extra env values for the API, e.g.
// { STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: 'whsec_fake', STRIPE_API_BASE: fake.url }.
export async function startServer(port, { vars = {}, r2 = false, state } = {}) {
  port = port || Number(process.env.TEST_PORT) || await freePort();
  const dir = mkdtempSync(path.join(tmpdir(), 'brigade-test-'));
  mkdirSync(path.join(dir, 'dist'));
  writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html>');
  for (const n of ['functions', 'node_modules']) symlinkSync(path.join(ROOT, n), path.join(dir, n));
  writeConfig(dir, r2);
  writeFileSync(path.join(dir, '.dev.vars'), `AUTH_SECRET=test-secret\nADMIN_EMAILS=${ADMIN.email}, second.admin@example.test\nCRON_SECRET=${CRON_SECRET}\n${Object.entries(vars).map(([k, v]) => `${k}=${v}\n`).join('')}`);
  const child = spawn(path.join(ROOT, 'node_modules', '.bin', 'wrangler'),
    ['pages', 'dev', 'dist', '--port', String(port), '--persist-to', state || path.join(dir, 'state')],
    { cwd: dir, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_API_TOKEN: '' }, detached: true });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = `http://localhost:${port}`;
  const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); };
  for (let i = 0; i < 120; i += 1) {
    try { if ([200, 503].includes((await fetch(`${base}/api/health`)).status)) return { base, stop, dir }; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  throw new Error(`Test server did not start:\n${log.slice(-2000)}`);
}

// Runs SQL on a test database folder (startServer's state option), locally
// only: --local with a throwaway config, never --remote. Returns the result rows.
export function localSql(state, sql) {
  const dir = mkdtempSync(path.join(tmpdir(), 'brigade-sql-'));
  try {
    writeConfig(dir);
    const out = execFileSync(path.join(ROOT, 'node_modules', '.bin', 'wrangler'),
      ['d1', 'execute', 'brigade-test', '--local', '--persist-to', state, '--json', '--command', sql],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_API_TOKEN: '' } });
    return JSON.parse(out).flatMap((r) => r.results || []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function client(base) {
  const call = async (method, p, body, token, headers = {}) => {
    const res = await fetch(`${base}/api/${p}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
  const fn = async (name, payload, token) => (await call('POST', `functions/${name}`, payload ?? {}, token)).data;
  const create = async (type, body, token) => (await call('POST', `entities/${type}`, body, token)).data;
  const update = async (type, id, body, token) => call('PUT', `entities/${type}/${id}`, body, token);
  const list = async (type, token) => (await call('GET', `entities/${type}`, undefined, token)).data;
  return { call, fn, create, update, list };
}

// Dates and times in the gym's time zone.
export const eastern = (ms = Date.now()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};
export const addDays = (key, n) => new Date(Date.parse(`${key}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const tokenOf = (link) => /#(?:invite|reset)=([\w-]+)$/.exec(link)[1];
