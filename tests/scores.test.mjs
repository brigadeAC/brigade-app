// Workout scores, leaderboard and weekly streak (Phase 3: MEMBER).
// Runs the real API on a throwaway local database (see server.mjs).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, eastern, addDays, tokenOf, ADMIN } from './server.mjs';

let srv; let api; let admin; let coach;
const m = {};
const kids = {};
const today = eastern().date;

async function addMember(name, last) {
  const email = `${name}@example.test`;
  const c = await api.create('Client', { full_name: `${name} ${last}`, email, status: 'active' }, coach.token);
  const inv = await api.fn('createInvite', { client_id: c.id }, coach.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: `${name} ${last}`, password: 'member-pass-1' });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  m[name] = { token: reg.data.token, client: c };
  return m[name];
}

const SECTIONS = [
  { id: 's1', kind: 'warmup', title: 'Warm-up', description: '3 rounds easy', scoring: { type: 'none', lower_is_better: false }, movement_ids: [], benchmark_id: null },
  { id: 's2', kind: 'strength', title: 'Back Squat', description: '5-5-5', scoring: { type: 'load', unit: 'lb', lower_is_better: false }, movement_ids: [], benchmark_id: null },
  { id: 's3', kind: 'metcon', title: 'Fran', description: '21-15-9', scoring: { type: 'time', time_cap_sec: 600, lower_is_better: true }, movement_ids: [], benchmark_id: null },
  { id: 's4', kind: 'metcon', title: 'AMRAP 12', description: '5 pull-ups, 10 push-ups, 15 squats', scoring: { type: 'rounds_reps', reps_per_round: 30, lower_is_better: false }, movement_ids: [], benchmark_id: null },
];
const makeWorkout = (extra = {}) => api.create('Workout', {
  date: today, class_type_id: null, title: 'Test day', sections: SECTIONS, coach_notes: 'secret', status: 'published', publish_at: null, ...extra,
}, admin.token);
const log = (who, w, section_id, value, extra = {}) => api.fn('logScore', { workout_id: w.id, section_id, division: 'rx', value, comment: '', ...extra }, who.token);

let wod;
before(async () => {
  srv = await startServer();
  api = client(srv.base);
  const first = await api.call('POST', 'auth/register', { email: ADMIN.email, password: ADMIN.password, full_name: 'Ada Admin' });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  admin = { token: first.data.token };
  const inv = await api.fn('createInvite', { email: 'coach@example.test', full_name: 'Cody Coach' }, admin.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: 'Cody Coach', password: 'coach-pass-1' });
  coach = { token: reg.data.token, id: reg.data.user.id }; // default role: coach (has classes.run)
  await addMember('ava', 'Stone');
  await addMember('ben', 'Hart');
  await addMember('cal', 'Ng');
  await addMember('pam', 'Parent');
  kids.kit = await api.create('Client', { full_name: 'Kit Parent', status: 'active' }, coach.token);
  assert.equal((await api.fn('linkGuardian', { client_id: kids.kit.id, guardian_client_id: m.pam.client.id }, admin.token)).success, true);
  wod = await makeWorkout();
  assert.ok(wod.id, JSON.stringify(wod));
});
after(() => srv?.stop());

test('a member logs a score, and logging again updates it', async () => {
  const r = await log(m.ava, wod, 's3', { seconds: 245 }, { comment: 'Unbroken thrusters' });
  assert.equal(r.success, true, r.error);
  assert.equal(r.score.client_id, m.ava.client.id);
  assert.equal(r.score.sort_value, 245);
  assert.equal(r.score.display, '4:05');
  assert.equal(r.score.date, today);
  const again = await log(m.ava, wod, 's3', { seconds: 230 }, { division: 'rx_plus' });
  assert.equal(again.success, true, again.error);
  assert.equal(again.updated, true);
  assert.equal(again.score.id, r.score.id, 'same record');
  assert.equal(again.score.sort_value, 230);
  const mine = await api.fn('myScores', {}, m.ava.token);
  assert.equal(mine.scores.filter((s) => s.section_id === 's3').length, 1, 'one score per section');
  assert.equal(mine.scores[0].workout_title, 'Test day');
  // Put it back to Rx for the leaderboard test.
  assert.equal((await log(m.ava, wod, 's3', { seconds: 245 })).success, true);
});

test('a member cannot log or delete a score for another member', async () => {
  const r = await log(m.ben, wod, 's3', { seconds: 300 }, { client_id: m.ava.client.id });
  assert.equal(r.success, false);
  assert.equal(r.code, 'forbidden');
  const avaScore = (await api.fn('myScores', {}, m.ava.token)).scores.find((s) => s.section_id === 's3');
  assert.equal((await api.fn('deleteScore', { score_id: avaScore.id }, m.ben.token)).success, false);
  // Scores are written only through logScore, never the raw entity API.
  const raw = await api.call('POST', 'entities/WorkoutScore', { workout_id: wod.id, section_id: 's3', client_id: m.ben.client.id, sort_value: 1 }, m.ben.token);
  assert.equal(raw.status, 403);
  // A parent cannot log for someone else's child or another adult.
  assert.equal((await log(m.pam, wod, 's3', { seconds: 300 }, { client_id: m.cal.client.id })).success, false);
});

test('a parent logs and deletes a score for their linked child', async () => {
  const r = await log(m.pam, wod, 's4', { rounds: 5, reps: 12 }, { client_id: kids.kit.id, division: 'scaled' });
  assert.equal(r.success, true, r.error);
  assert.equal(r.score.client_id, kids.kit.id);
  const kidScores = await api.fn('myScores', { client_id: kids.kit.id }, m.pam.token);
  assert.equal(kidScores.scores.length, 1);
  assert.equal((await api.fn('myScores', {}, m.pam.token)).scores.length, 0, 'not on the parent\'s own list');
  assert.equal((await api.fn('myScores', { client_id: kids.kit.id }, m.ben.token)).success, false, 'others cannot read it');
  assert.equal((await api.fn('deleteScore', { score_id: r.score.id }, m.pam.token)).success, true);
  assert.equal((await api.fn('myScores', { client_id: kids.kit.id }, m.pam.token)).scores.length, 0);
});

test('staff with classes.run can log or fix any member\'s score', async () => {
  const r = await log(m.ben, wod, 's2', { load: 225, unit: 'lb' });
  assert.equal(r.success, true, r.error);
  assert.equal((await log(coach, wod, 's2', { load: 255, unit: 'lb' })).success, false, 'staff must name the member');
  const fix = await log(coach, wod, 's2', { load: 235, unit: 'lb' }, { client_id: m.ben.client.id });
  assert.equal(fix.success, true, fix.error);
  assert.equal(fix.score.id, r.score.id, 'fixed in place');
  assert.equal(fix.score.sort_value, 235);
  const audit = (await api.call('GET', 'audit?limit=200', undefined, admin.token)).data;
  assert.ok(audit.some((e) => e.action === 'score_updated' && e.target_id === r.score.id));
});

test('sort_value: time, capped time, rounds + reps and load', async () => {
  const capped = await log(m.ben, wod, 's3', { capped: true, reps: 40 });
  assert.equal(capped.success, true, capped.error);
  assert.ok(capped.score.sort_value > 600, 'capped ranks below every finisher');
  assert.equal(capped.score.display, 'Capped, 40 reps');
  const capped2 = await log(m.cal, wod, 's3', { capped: true, reps: 60 });
  assert.ok(capped2.score.sort_value < capped.score.sort_value, 'more reps before the cap is better');
  assert.equal((await log(m.cal, wod, 's3', { seconds: 700 })).code, 'bad_value', 'over the cap without ticking it');
  assert.equal((await log(m.cal, wod, 's3', { seconds: 0 })).success, false);

  const rr = await log(m.cal, wod, 's4', { rounds: 7, reps: 12 });
  assert.equal(rr.score.sort_value, 7012);
  assert.equal(rr.score.display, '7 rounds + 12');
  assert.equal((await log(m.cal, wod, 's4', { rounds: 7, reps: 31 })).success, false, 'more extra reps than a round');

  const kg = await log(m.cal, wod, 's2', { load: 100, unit: 'kg' });
  assert.equal(kg.success, true, kg.error);
  assert.equal(kg.score.value.load, 100);
  assert.equal(kg.score.value.unit, 'kg');
  assert.ok(Math.abs(kg.score.sort_value - 220.46) < 0.01, 'compared in the section\'s unit');
  assert.equal((await log(m.cal, wod, 's2', { load: -5 })).success, false);
  assert.equal((await log(m.cal, wod, 's1', { done: true })).success, false, 'warm-up is not scored');
  assert.equal((await log(m.cal, wod, 's3', { seconds: 200 }, { division: 'beast' })).success, false, 'unknown division');
});

test('leaderboard ranks by version, then Rx before Modified, then score; filters by version and Rx', async () => {
  // s3 now: ava 4:05 Rx, ben capped 40 Rx, cal capped 60 Rx (logged before versions were set up).
  const cfg = await api.fn('saveWorkoutLevels', {
    levels: [{ id: 'freedom', name: 'Freedom', note: 'Advanced' }, { id: 'independence', name: 'Independence' }, { id: 'liberty', name: 'Liberty', note: 'Beginner' }],
    class_types: { _general: ['freedom', 'liberty'] },
  }, coach.token);
  assert.equal(cfg.success, true, cfg.error);
  await addMember('dee', 'Vance');
  await addMember('eli', 'Moss');
  await addMember('gus', 'Ortiz');
  // A day where only the workout (s3) has versions; the strength (s2) everyone does the same.
  const vw = await makeWorkout({ title: 'Versions day', sections: SECTIONS.map((x) => (x.id === 's3' ? { ...x, use_versions: true, versions: { freedom: 'Rx: 21-15-9', liberty: 'Light: 15-12-9' } } : x)) });
  const day = await api.fn('todayWorkout', { date: today }, m.dee.token);
  const dw = day.workouts.find((w) => w.id === vw.id);
  assert.deepEqual(dw.levels.map((l) => l.name), ['Freedom', 'Liberty'], 'program offers its versions');
  assert.equal(dw.sections.find((x) => x.id === 's3').versions.liberty, 'Light: 15-12-9');
  // Strength has no versions and no Rx question: a plain weight is enough.
  const lift = await log(m.dee, vw, 's2', { load: 135 }, { division: undefined });
  assert.equal(lift.success, true, lift.error);
  assert.equal(lift.score.level_id, null);
  assert.equal(lift.score.rx, null);
  const noLevel = await log(m.dee, vw, 's3', { seconds: 150 }, { rx: false });
  assert.equal(noLevel.code, 'bad_level', 'must pick a version on a part that has them');
  assert.equal((await log(m.dee, vw, 's3', { seconds: 150 }, { level_id: 'independence', rx: false })).code, 'bad_level', 'version not offered here');
  const dee = await log(m.dee, vw, 's3', { seconds: 150 }, { level_id: 'liberty', rx: false, comment: 'Light bar' });
  assert.equal(dee.success, true, dee.error);
  assert.equal(dee.score.division_label, 'Liberty · Modified');
  assert.equal((await log(m.eli, vw, 's3', { seconds: 400 }, { level_id: 'freedom', rx: true })).success, true);
  assert.equal((await log(m.gus, vw, 's3', { seconds: 100 }, { level_id: 'freedom', rx: false })).success, true);
  assert.equal((await log(m.ava, vw, 's3', { seconds: 300 }, { level_id: 'liberty', rx: true })).success, true);
  assert.equal((await log(m.gus, vw, 's3', { seconds: 100 }, { level_id: 'freedom', division: undefined })).code, 'bad_rx', 'Rx on or off must be sent');

  const board = await api.fn('leaderboard', { workout_id: vw.id, section_id: 's3' }, m.ava.token);
  assert.equal(board.success, true, board.error);
  assert.deepEqual(board.rows.map((r) => r.name), ['eli M.', 'gus O.', 'ava S.', 'dee V.']);
  assert.deepEqual(board.rows.map((r) => r.division_label), ['Freedom · Rx', 'Freedom · Modified', 'Liberty · Rx', 'Liberty · Modified']);
  assert.deepEqual(board.rows.map((r) => r.rank), [1, 2, 3, 4]);
  assert.deepEqual(board.levels.map((l) => l.id), ['freedom', 'liberty']);
  assert.equal(board.rows.find((r) => r.name === 'dee V.').comment, 'Light bar');
  assert.equal(board.rows.find((r) => r.name === 'ava S.').mine, true);
  assert.ok(!('client_id' in board.rows[0]), 'no member ids on the board');
  const freedom = await api.fn('leaderboard', { workout_id: vw.id, section_id: 's3', level_id: 'freedom' }, m.ava.token);
  assert.deepEqual(freedom.rows.map((r) => r.name), ['eli M.', 'gus O.']);
  const rx = await api.fn('leaderboard', { workout_id: vw.id, section_id: 's3', rx: true }, m.ava.token);
  assert.deepEqual(rx.rows.map((r) => r.name), ['eli M.', 'ava S.']);
  const mod = await api.fn('leaderboard', { workout_id: vw.id, section_id: 's3', rx: false }, m.ava.token);
  assert.deepEqual(mod.rows.map((r) => r.name), ['gus O.', 'dee V.']);
  // Members can't change the versions.
  assert.equal((await api.fn('saveWorkoutLevels', { levels: [], class_types: {} }, m.ben.token)).success, false);
  // Turn versions off again for the rest of the file.
  assert.equal((await api.fn('saveWorkoutLevels', { levels: cfg.levels, class_types: {} }, coach.token)).success, true);

  // Higher is better for rounds + reps; default section is the first metcon.
  assert.equal((await log(m.ava, wod, 's4', { rounds: 8, reps: 0 })).success, true);
  const amrap = await api.fn('leaderboard', { workout_id: wod.id, section_id: 's4' }, m.dee.token);
  assert.deepEqual(amrap.rows.map((r) => r.name), ['ava S.', 'cal N.']);
  const dflt = await api.fn('leaderboard', { workout_id: wod.id }, m.dee.token);
  assert.equal(dflt.section.id, 's3');
  assert.deepEqual(dflt.sections.map((s) => s.id), ['s2', 's3', 's4']);
  assert.equal((await api.fn('leaderboard', { workout_id: wod.id }, coach.token)).success, true, 'staff see it too');
});

test('drafts, scheduled and future workouts cannot be scored or seen', async () => {
  const draft = await makeWorkout({ status: 'draft', title: 'Draft' });
  assert.equal((await log(m.ava, draft, 's3', { seconds: 200 })).code, 'not_published');
  assert.equal((await log(coach, draft, 's3', { seconds: 200 }, { client_id: m.ava.client.id })).code, 'not_published');
  assert.equal((await api.fn('leaderboard', { workout_id: draft.id }, m.ava.token)).success, false);
  const later = await makeWorkout({ title: 'Later', publish_at: new Date(Date.now() + 3600000).toISOString() });
  assert.equal((await log(m.ava, later, 's3', { seconds: 200 })).code, 'not_published');
  const tomorrow = await makeWorkout({ title: 'Tomorrow', date: addDays(today, 1) });
  assert.equal((await log(m.ava, tomorrow, 's3', { seconds: 200 })).code, 'too_early');
  const day = await api.fn('todayWorkout', { date: today }, m.ava.token);
  assert.ok(day.workouts.some((w) => w.id === wod.id));
  assert.ok(!day.workouts.some((w) => w.id === draft.id || w.id === later.id), 'members see published only');
  assert.ok(day.workouts.every((w) => !('coach_notes' in w)), 'coach notes stay with staff');
});

test('weekly streak counts consecutive weeks with a score or check-in', async () => {
  const fay = await addMember('fay', 'Lowe');
  assert.deepEqual(
    (({ weeks, this_week_count }) => ({ weeks, this_week_count }))(await api.fn('weeklyStreak', {}, fay.token)),
    { weeks: 0, this_week_count: 0 },
  );
  // Last week and the week before, by score.
  for (const n of [7, 14]) {
    const w = await makeWorkout({ date: addDays(today, -n), title: `Past ${n}` });
    assert.equal((await log(fay, w, 's3', { seconds: 300 })).success, true);
  }
  let s = await api.fn('weeklyStreak', {}, fay.token);
  assert.equal(s.weeks, 2, 'this week has nothing yet, the streak still stands');
  assert.equal(s.this_week_count, 0);
  // Three weeks back by class check-in.
  await api.fn('setStaffRole', { user_id: coach.id, role: 'manager' }, admin.token);
  const d = addDays(today, -21);
  const sess = await api.create('ClassSession', { class_type_id: null, class_type_name: 'CrossFit', date: d, start_time: '09:00', duration_min: 60, slot_id: null }, coach.token);
  const res = await api.create('Reservation', { session_id: sess.id, date: d, client_id: fay.client.id, status: 'checked_in' }, coach.token);
  assert.ok(res.id, JSON.stringify(res));
  s = await api.fn('weeklyStreak', {}, fay.token);
  assert.equal(s.weeks, 3);
  // A score today counts this week too.
  assert.equal((await log(fay, wod, 's3', { seconds: 320 })).success, true);
  s = await api.fn('weeklyStreak', {}, fay.token);
  assert.equal(s.weeks, 4);
  assert.equal(s.this_week_count, 1);
  // A gap breaks it: nothing five weeks back counts.
  const w5 = await makeWorkout({ date: addDays(today, -35), title: 'Old' });
  assert.equal((await log(fay, w5, 's3', { seconds: 300 })).success, true);
  assert.equal((await api.fn('weeklyStreak', {}, fay.token)).weeks, 4);
  // Others cannot read it.
  assert.equal((await api.fn('weeklyStreak', { client_id: fay.client.id }, m.ava.token)).success, false);
});

test('strength: a weight for every set, sets x reps, and Wodify-style lift PRs from class scores', async () => {
  const lib = await api.fn('workoutLibrary', {}, admin.token);
  const squat = lib.movements.find((x) => x.name === 'Back Squat');
  const mk = (date, scoring, title) => api.create('Workout', {
    date, class_type_id: null, title, status: 'published', publish_at: null, coach_notes: '',
    sections: [{ id: 'st', kind: 'strength', title: 'Back Squat', description: 'Build', scoring, movement_ids: [squat.id], benchmark_id: null }],
  }, admin.token);
  await addMember('hal', 'Reed');
  const w1 = await mk(addDays(today, -2), { type: 'load', unit: 'lb', sets: 3, reps: 3, per_set: true }, 'Squat day 1');
  const r1 = await log(m.hal, w1, 'st', { unit: 'lb', sets_detail: [{ reps: 3, load: 135 }, { reps: 3, load: 145 }, { reps: 3, load: 155 }] }, { division: undefined });
  assert.equal(r1.success, true, r1.error);
  assert.equal(r1.score.display, '3×135, 3×145, 3×155 lb');
  assert.equal(r1.score.sort_value, 155);
  assert.equal(r1.pr, false, 'first time: the baseline');
  assert.equal((await log(m.hal, w1, 'st', { unit: 'lb', sets_detail: [{ reps: 0, load: 135 }] }, { division: undefined })).success, false, 'reps must be 1+');
  const hist = await api.fn('liftHistory', { movement_id: squat.id }, m.hal.token);
  assert.deepEqual(hist.entries.map((e) => `${e.reps}@${e.load}`).sort(), ['3@135', '3@145', '3@155'], 'each set is its own entry');

  const w2 = await mk(addDays(today, -1), { type: 'load', unit: 'lb', sets: 3, reps: 3, per_set: true }, 'Squat day 2');
  const r2 = await log(m.hal, w2, 'st', { unit: 'lb', sets_detail: [{ reps: 3, load: 145 }, { reps: 3, load: 155 }, { reps: 3, load: 155 }] }, { division: undefined });
  assert.equal(r2.pr, true);
  assert.equal(r2.pr_kind, 'volume', 'two sets of 3 at 155 beats one');

  const w3 = await mk(today, { type: 'load', unit: 'lb', sets: 5, reps: 3 }, 'Squat day 3');
  const r3 = await log(m.hal, w3, 'st', { load: 165, unit: 'lb' }, { division: undefined });
  assert.equal(r3.success, true, r3.error);
  assert.equal(r3.score.display, '5×3 @ 165 lb', 'sets and reps come from the prescription');
  assert.equal(r3.score.value.sets, 5);
  assert.equal(r3.pr, true);
  assert.equal(r3.pr_kind, 'weight');
});

test('each round / each set: a score per round, ranked by total (time: lower is better)', async () => {
  const w = await api.create('Workout', {
    date: today, class_type_id: null, title: 'Intervals', status: 'published', publish_at: null, coach_notes: '',
    sections: [
      { id: 'er', kind: 'metcon', title: 'Every 3:30 x 5', description: 'Score each set for time', scoring: { type: 'each_round', round_metric: 'time', rounds: 5 }, movement_ids: [], benchmark_id: null },
      { id: 'mr', kind: 'strength', title: 'Max strict pull-ups', description: '3 sets, max reps', scoring: { type: 'each_round', round_metric: 'reps', rounds: 3, rx: false }, movement_ids: [], benchmark_id: null },
    ],
  }, admin.token);
  await addMember('ivy', 'Park');
  await addMember('jon', 'Lee');
  const a = await log(m.ivy, w, 'er', { rounds: [67, 66, 73, 70, 75] }, { division: undefined, rx: true });
  assert.equal(a.success, true, a.error);
  assert.equal(a.score.display, '1:07, 1:06, 1:13, 1:10, 1:15 (total 5:51)');
  assert.equal(a.score.sort_value, 351);
  assert.equal((await log(m.jon, w, 'er', { rounds: [60, 61, 62, 63, 64] }, { division: undefined, rx: true })).success, true);
  assert.equal((await log(m.hal, w, 'er', { rounds: [50, 50, 50] }, { division: undefined, rx: true })).success, true, 'stopped after 3 rounds');
  assert.equal((await log(m.gus, w, 'er', { rounds: [] }, { division: undefined, rx: true })).success, false);
  const board = await api.fn('leaderboard', { workout_id: w.id, section_id: 'er' }, m.ivy.token);
  assert.deepEqual(board.rows.map((r) => r.name), ['jon L.', 'ivy P.', 'hal R.'], 'fastest total first; unfinished rounds rank last');
  const reps = await log(m.ivy, w, 'mr', { rounds: [12, 9, 8] }, { division: undefined });
  assert.equal(reps.success, true, reps.error);
  assert.equal(reps.score.display, '12, 9, 8 (total 29 reps)');
  assert.equal(reps.score.rx, null, 'no Rx question when the coach turned it off');
  assert.equal((await log(m.ivy, w, 'mr', { rounds: [12.5] }, { division: undefined })).success, false, 'whole reps only');
});
