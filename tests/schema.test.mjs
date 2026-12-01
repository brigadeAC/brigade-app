// Schema version: databases already set up skip the table/index/seed setup on
// cold start, and a change to that setup can't ship without a version bump.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer, localSql } from './server.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const API = readFileSync(path.join(ROOT, 'functions', 'api', '[[path]].js'), 'utf8');
const PASSKEYS = readFileSync(path.join(ROOT, 'functions', '_lib', 'passkeys.js'), 'utf8');

const versionLine = /^const SCHEMA_VERSION = (\d+); \/\/ schema hash: ([0-9a-f]{12})$/m.exec(API);
const SCHEMA_VERSION = Number(versionLine?.[1]);
const RECORDED_HASH = versionLine?.[2];

// A top-level declaration's source: from its first line to the next line that
// starts with `}` or `]` (how every top-level block in these files ends).
function block(src, name) {
  const lines = src.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^(export )?(const ${name} = |(async )?function ${name}\\()`).test(l));
  if (start < 0) return null;
  let end = start;
  while (end < lines.length && !(end > start && /^[\]}]/.test(lines[end]))) end += 1;
  return lines.slice(start, end + 1).join('\n');
}
const find = (name) => block(API, name) ?? block(PASSKEYS, name);

// Everything ensureSchema runs: its own body, every list it spreads in, every
// helper it awaits, and the seed data those helpers insert.
function schemaSource() {
  const main = find('ensureSchema');
  assert.ok(main, 'ensureSchema not found');
  const names = [
    ...[...main.matchAll(/\.\.\.([A-Z_][A-Z0-9_]*)/g)].map((m) => m[1]),
    ...[...main.matchAll(/await (\w+)\(env\)/g)].map((m) => m[1]),
    'COACHING_EXERCISES', 'COACHING_TEMPLATES', 'SEED_MOVEMENTS', 'SEED_BENCHMARKS',
  ];
  const parts = [main];
  for (const n of [...new Set(names)]) {
    const b = find(n);
    assert.ok(b, `${n} (used by schema setup) not found`);
    parts.push(b);
  }
  return parts.join('\n').replace(/\s+/g, ' ');
}

test('schema/seed setup changes come with a SCHEMA_VERSION bump', () => {
  assert.ok(versionLine, 'expected a line like: const SCHEMA_VERSION = 1; // schema hash: <12 hex>');
  const hash = createHash('sha256').update(schemaSource()).digest('hex').slice(0, 12);
  assert.equal(hash, RECORDED_HASH,
    `The schema or seed setup changed. Bump SCHEMA_VERSION to ${SCHEMA_VERSION + 1} in functions/api/[[path]].js `
    + `and change its comment to: // schema hash: ${hash}`);
});

const version = (state) => localSql(state, `SELECT value FROM app_state WHERE key = 'schema_version'`)[0]?.value;
const hasTable = (state, name) => localSql(state, `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${name}'`).length > 0;

test('fresh database records the version; later boots skip setup; a lower version reruns it', async () => {
  const state = mkdtempSync(path.join(tmpdir(), 'brigade-schema-'));
  let srv;
  try {
    // 1. Brand-new empty database: full setup runs (startServer already called /api/health).
    srv = await startServer(undefined, { state });
    srv.stop(); srv = null;
    assert.equal(version(state), String(SCHEMA_VERSION));
    assert.ok(hasTable(state, 'client_guardians'));
    assert.ok(Number(localSql(state, `SELECT COUNT(*) AS n FROM entities WHERE entity_type = 'CoachingExercise'`)[0].n) > 0, 'seeds ran');

    // 2. Version already current: a new process must not run the CREATE statements.
    localSql(state, 'DROP TABLE client_guardians');
    srv = await startServer(undefined, { state });
    srv.stop(); srv = null;
    assert.equal(hasTable(state, 'client_guardians'), false, 'setup ran even though the version was current');

    // 3. Stored version lower than the code's: setup reruns and the version is updated.
    localSql(state, `UPDATE app_state SET value = '0' WHERE key = 'schema_version'`);
    srv = await startServer(undefined, { state });
    srv.stop(); srv = null;
    assert.ok(hasTable(state, 'client_guardians'), 'setup did not rerun for an older version');
    assert.equal(version(state), String(SCHEMA_VERSION));
  } finally {
    srv?.stop();
    rmSync(state, { recursive: true, force: true, maxRetries: 5 });
  }
});
