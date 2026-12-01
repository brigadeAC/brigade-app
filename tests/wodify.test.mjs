// Wodify programming import: programs become class types, workouts copy with
// sections/scoring/notes, re-runs skip unchanged ones, coaches' own workouts are kept,
// nightly sync refreshes changed ones, and only admins can run it.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, client, tokenOf, ADMIN, CRON_SECRET, eastern, addDays } from './server.mjs';

const today = eastern().date;
const d1 = addDays(today, 1); const d2 = addDays(today, 2); const d3 = addDays(today, 3);
let detailCalls = 0;
let keySeen = '';
const programs = [
  { id: 10847, name: 'CrossFit', is_active: true },
  { id: 98743, name: 'Teens', is_active: true },
  { id: 26097, name: 'Special Ops', is_active: false },
];
const workouts = {
  501: {
    id: 501, name: 'CrossFit - Day 1', date: d1, program_id: 10847, internal_publish_date: today, internal_publish_time: '12:00:00',
    comment: '', copied_from_workout: 'Mayhem Gym - Day 1',
    notes: '<p><strong>STIMULUS</strong></p><p>Steady &amp; smooth.</p><p><a href="https://youtu.be/x">Coach video</a></p>',
    updated: { updated_on_datetime: '2026-11-25T00:00:00Z' },
    workout_components: [
      { id: 1, order: 1, is_section: true, name: 'Warm-up' },
      { id: 2, order: 2, name: 'Warm Up', description: '<p>2:00 Bike<br>10 Air Squats</p>', result_type: 'No Measure' },
      { id: 3, order: 3, name: 'Back Squat', component: 'Back Squat', component_id: 22, description: '<p>5x5</p>', result_type: 'Weight', component_type: 'Weightlifting', uom_weight: 'lb', scaling_id: 2, scaling: 'Scaled / RX' },
      { id: 4, order: 4, name: 'WORKOUT', component: 'WORKOUT', component_id: 9001, component_type: 'Metcon', description: '<p>Freedom (RX)<br>15:00 AMRAP</p><ul><li>4 Pull-Ups</li><li>8 DB Bench</li></ul><p>Liberty (Beginner)<br>15:00 AMRAP<br>4 Ring Rows</p>', result_type: 'AMRAP - Rounds & Reps', scaling_id: 2, scaling: 'Scaled / RX', comment: '<p>Scale to ring rows.</p>' },
      { id: 41, order: 4.2, is_section: true, name: 'Workout' },
      { id: 42, order: 4.4, name: 'Thrusters', component: 'Thruster', component_id: 333, component_type: 'Weightlifting', result_type: 'Weight', scaling_id: 2, description: '21-15-9 thrusters' },
      { id: 43, order: 4.6, is_section: true, name: 'Cool Down' },
      { id: 5, order: 5, name: 'Optional Cool Down', description: '<p>Stretch</p>', result_type: 'Checkmark', scaling_id: 0, scaling: 'None', videos: [{ name: 'Pec stretch', url: 'https://youtu.be/p' }] },
    ],
  },
  502: {
    id: 502, name: 'CrossFit - Day 2', date: d2, program_id: 10847, internal_publish_date: d1, internal_publish_time: '12:00:00',
    notes: '', updated: { updated_on_datetime: '2026-11-25T00:00:00Z' },
    workout_components: [{ id: 6, order: 1, name: 'Fran', component: 'Fran', component_id: 77, component_type: 'Metcon', is_benchmark: true, scaling_id: 2, description: '21-15-9', result_type: 'Time' },
      { id: 61, order: 2, name: 'Back Squat', component: 'Back Squat', component_id: 44226478, component_type: 'Weightlifting', result_type: 'Weightlifting Variable Reps & Sets', scaling_id: 2, description: '5-3-1' },
      { id: 62, order: 3, name: 'Bacon and Eggs', component: 'Bacon and Eggs', component_id: 5555, component_type: 'Metcon', result_type: 'Time', scaling_id: 2, description: 'For time' }],
  },
  503: {
    id: 503, name: 'CrossFit - Day 3', date: d3, program_id: 10847, internal_publish_date: d2, internal_publish_time: '12:00:00',
    notes: '', updated: { updated_on_datetime: '2026-11-25T00:00:00Z' },
    workout_components: [{ id: 7, order: 1, name: 'Row', description: '2k row', result_type: 'Time' },
      { id: 72, order: 3, name: 'Intervals', description: '<p>EVERY 3:30 (5 SETS)<br>60 Double Unders<br>(Score Each Set for Time)</p>', result_type: 'Each Round', each_round_type: '', scaling_id: 2 },
      { id: 71, order: 2, name: 'Bacon and Eggs', component: 'Bacon and Eggs', component_id: 5555, component_type: 'Metcon', result_type: 'Time', scaling_id: 2, description: 'For time again' }],
  },
  601: {
    id: 601, name: 'Teens - Day 1', date: d1, program_id: 98743, internal_publish_date: today, internal_publish_time: '12:00:00',
    notes: '', updated: { updated_on_datetime: '2026-11-25T00:00:00Z' },
    workout_components: [{ id: 8, order: 1, name: 'Each round', description: '5 rounds', result_type: 'Each Round', each_round_type: 'Calories' }],
  },
};
const header = (w) => { const { workout_components: _c, notes: _n, ...h } = w; return h; };

let fake; let fakeUrl;
let srv; let api; let admin; let coach;
const ok = (r, msg) => { assert.equal(r.success, true, `${msg || ''} ${r.error || JSON.stringify(r)}`); return r; };

before(async () => {
  fake = http.createServer((req, res) => {
    keySeen = req.headers['x-api-key'] || '';
    const u = new URL(req.url, 'http://x');
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (keySeen !== 'test-wodify-key') return send(401, { UserMessage: 'Unauthorized' });
    if (u.pathname === '/v1/programs') return send(200, { programs, pagination: { has_more: false } });
    if (u.pathname === '/v1/workouts/search') {
      const q = u.searchParams.get('q') || '';
      const pid = Number(/program_id\|eq\|(\d+)/.exec(q)?.[1]);
      const gte = /date\|gte\|([\d-]+)/.exec(q)?.[1] || '0000';
      const lte = /date\|lte\|([\d-]+)/.exec(q)?.[1] || '9999';
      const all = Object.values(workouts).filter((w) => w.program_id === pid && w.date >= gte && w.date <= lte).sort((a, b) => a.date.localeCompare(b.date));
      const size = Number(u.searchParams.get('page_size') || 50); const page = Number(u.searchParams.get('page') || 1);
      const slice = all.slice((page - 1) * size, page * size);
      return send(200, { workouts: slice.map(header), pagination: { page, page_size: slice.length, has_more: page * size < all.length } });
    }
    const m = /^\/v1\/workouts\/(\d+)$/.exec(u.pathname);
    if (m && workouts[m[1]]) { detailCalls += 1; return send(200, workouts[m[1]]); }
    return send(404, { UserMessage: 'Not found' });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}/v1`;

  srv = await startServer(undefined, { vars: { WODIFY_API_KEY: 'test-wodify-key', WODIFY_API_BASE: fakeUrl } });
  api = client(srv.base);
  const first = await api.call('POST', 'auth/register', { email: ADMIN.email, password: ADMIN.password, full_name: 'Ada Admin' });
  admin = { token: first.data.token };
  const inv = await api.fn('createInvite', { email: 'coach@example.test', full_name: 'Cody Coach' }, admin.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: 'Cody Coach', password: 'coach-pass-1' });
  coach = { token: reg.data.token };
});
after(async () => { srv?.stop(); fake?.close(); });

test('wodify: only admins can use it', async () => {
  const r = await api.fn('wodifyPrograms', {}, coach.token);
  assert.equal(r.success, false);
  assert.equal(r.code, 'forbidden');
});

test('wodify: lists programs, active first', async () => {
  const r = ok(await api.fn('wodifyPrograms', {}, admin.token));
  assert.equal(keySeen, 'test-wodify-key');
  assert.deepEqual(r.programs.map((p) => p.name), ['CrossFit', 'Teens', 'Special Ops']);
  assert.equal(r.sync.enabled, false);
});

test('wodify: import copies workouts, sections, scoring and notes', async () => {
  // A coach already wrote Teens for day 1 in the app; the import must keep it.
  const teens = await api.create('ClassType', { name: 'Teens', reservable: true, default_capacity: 12, default_duration_min: 60, is_active: true }, admin.token);
  ok(await api.fn('saveWorkout', { date: d1, class_type_id: teens.id, title: 'Coach-written teens', sections: [], status: 'draft' }, admin.token));

  const cf = ok(await api.fn('wodifyImportPage', { program_id: 10847, page: 1, from: today, to: addDays(today, 10) }, admin.token));
  assert.equal(cf.created, 3);
  assert.equal(cf.has_more, false);
  const tn = ok(await api.fn('wodifyImportPage', { program_id: 98743, page: 1, from: today, to: addDays(today, 10) }, admin.token));
  assert.equal(tn.kept, 1, 'coach-written workout kept');

  const types = await api.list('ClassType', admin.token);
  const crossfit = types.find((t) => t.name === 'CrossFit');
  assert.ok(crossfit, 'CrossFit class type made');
  assert.equal(crossfit.track_only, true);
  assert.equal(crossfit.reservable, false);
  assert.equal(types.filter((t) => t.name === 'Teens').length, 1, 'existing Teens class type reused');

  const week = ok(await api.fn('listWorkouts', { from: today, to: addDays(today, 6) }, admin.token));
  const w1 = week.workouts.find((w) => w.wodify_id === 501);
  assert.equal(w1.title, 'CrossFit - Day 1');
  assert.equal(w1.status, 'published');
  assert.equal(w1.class_type_id, crossfit.id);
  assert.deepEqual(w1.sections.map((s) => [s.kind, s.title, s.scoring.type]), [
    ['warmup', 'Warm Up', 'none'], ['strength', 'Back Squat', 'load'], ['metcon', 'WORKOUT', 'rounds_reps'], ['metcon', 'Thrusters', 'load'], ['accessory', 'Optional Cool Down', 'check'],
  ]);
  assert.equal(w1.sections[0].description, '2:00 Bike\n10 Air Squats');
  assert.match(w1.sections[2].description, /15:00 AMRAP\n\n?• 4 Pull-Ups\n• 8 DB Bench/);
  assert.match(w1.sections[2].versions.freedom, /^Freedom \(RX\)\n15:00 AMRAP/);
  assert.match(w1.sections[2].versions.liberty, /^Liberty \(Beginner\)\n15:00 AMRAP\n4 Ring Rows/);
  assert.equal(w1.sections[2].versions.independence, undefined);
  assert.notEqual(w1.sections[2].scoring.rx, false, 'Wodify scales it, so Rx/Modified is asked');
  assert.equal(w1.sections[4].scoring.rx, false, 'not scaled in Wodify, so no Rx/Modified');
  assert.match(w1.sections[2].description, /Scale to ring rows\./);
  assert.match(w1.sections[4].description, /Video: Pec stretch https:\/\/youtu\.be\/p/);
  assert.match(w1.coach_notes, /STIMULUS\nSteady & smooth\.\nCoach video \(https:\/\/youtu\.be\/x\)/);
  assert.equal(w1.sections[1].scoring.unit, 'lb');
  const teensDay1 = week.workouts.find((w) => w.date === d1 && w.class_type_id === teens.id);
  assert.equal(teensDay1.title, 'Coach-written teens');
});

test('wodify: parts link to lifts and benchmarks so history follows the movement', async () => {
  const week = ok(await api.fn('listWorkouts', { from: today, to: addDays(today, 6) }, admin.token));
  const lib = ok(await api.fn('workoutLibrary', {}, admin.token));
  const squat = lib.movements.filter((x) => x.name === 'Back Squat');
  assert.equal(squat.length, 1, 'one Back Squat, not one per Wodify id');
  assert.deepEqual([...squat[0].wodify_component_ids].sort((a, b) => a - b), [22, 44226478]);
  const w1 = week.workouts.find((w) => w.wodify_id === 501);
  const w2 = week.workouts.find((w) => w.wodify_id === 502);
  const w3 = week.workouts.find((w) => w.wodify_id === 503);
  assert.deepEqual(w1.sections.find((x) => x.title === 'Back Squat').movement_ids, [squat[0].id]);
  assert.deepEqual(w2.sections.find((x) => x.title === 'Back Squat').movement_ids, [squat[0].id]);
  const fran = lib.benchmarks.filter((b) => b.name === 'Fran');
  assert.equal(fran.length, 1, 'Fran reuses the library benchmark');
  assert.equal(w2.sections.find((x) => x.title === 'Fran').benchmark_id, fran[0].id);
  assert.equal(w1.sections.find((x) => x.title === 'WORKOUT').benchmark_id, null, 'a one-off daily workout is not a benchmark');
  const bacon = lib.benchmarks.find((b) => b.name === 'Bacon and Eggs');
  assert.ok(bacon, 'a custom workout programmed twice becomes a benchmark');
  assert.equal(w3.sections.find((x) => x.title === 'Bacon and Eggs').benchmark_id, bacon.id);
  assert.equal(w2.sections.find((x) => x.title === 'Bacon and Eggs').benchmark_id, bacon.id, 'the earlier day is linked too');
  assert.equal(w3.sections.find((x) => x.title === 'Row').benchmark_id, null);
  assert.deepEqual(w1.sections.find((x) => x.title === 'Thrusters').movement_ids, [], 'a lift inside the workout is not lift history');
  const iv = w3.sections.find((x) => x.title === 'Intervals');
  assert.equal(iv.scoring.type, 'each_round');
  assert.equal(iv.scoring.round_metric, 'time', 'Score each set for time');
  assert.equal(iv.scoring.rounds, 5);
  assert.equal(iv.kind, 'metcon');
  assert.equal(lib.movements.filter((x) => (x.wodify_component_ids || []).includes(333)).length, 0);
});

test('wodify: running again skips unchanged workouts', async () => {
  const before = detailCalls;
  const r = ok(await api.fn('wodifyImportPage', { program_id: 10847, page: 1, from: today, to: addDays(today, 10) }, admin.token));
  assert.equal(r.unchanged, 3);
  assert.equal(detailCalls, before, 'no detail requests for unchanged workouts');
  const p = ok(await api.fn('wodifyPrograms', {}, admin.token));
  assert.equal(p.programs.find((x) => x.id === 10847).imported.count, 3);
});

test('wodify: nightly sync picks up changes made in Wodify', async () => {
  ok(await api.fn('wodifySaveSync', { enabled: true, program_ids: [10847] }, admin.token));
  workouts[502] = { ...workouts[502], name: 'CrossFit - Day 2 (edited)', updated: { updated_on_datetime: '2026-11-29T00:00:00Z' } };
  const res = await fetch(`${srv.base}/api/cron/program-tick`, { method: 'POST', headers: { 'x-cron-secret': CRON_SECRET } });
  assert.equal(res.status, 200);
  const week = ok(await api.fn('listWorkouts', { from: today, to: addDays(today, 6) }, admin.token));
  assert.equal(week.workouts.find((w) => w.wodify_id === 502).title, 'CrossFit - Day 2 (edited)');
  const p = ok(await api.fn('wodifyPrograms', {}, admin.token));
  assert.equal(p.last_sync.updated, 1);
});

test('wodify: members never see coach notes', async () => {
  const c = await api.create('Client', { full_name: 'Mia Member', email: 'mia@example.test', status: 'active' }, admin.token);
  const inv = await api.fn('createInvite', { client_id: c.id }, admin.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: 'Mia Member', password: 'member-pass-1' });
  const r = ok(await api.fn('todayWorkout', { date: d1 }, reg.data.token));
  // Day 1 publishes at noon today; whether or not it's visible yet, notes must never appear.
  for (const w of r.workouts) assert.equal(w.coach_notes, undefined);
});
