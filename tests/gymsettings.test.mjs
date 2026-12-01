// Settings > Gym: business details and gym-wide switches.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, tokenOf, ADMIN, eastern } from './server.mjs';

let srv; let api; let admin; let coach; const m = {};
const ok = (r, msg) => { assert.equal(r.success, true, `${msg || ''} ${r.error || JSON.stringify(r)}`); return r; };

async function member(key, name) {
  const c = await api.create('Client', { full_name: name, email: `${key}@example.test`, status: 'active' }, coach.token);
  const inv = await api.fn('createInvite', { client_id: c.id }, coach.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: name, password: 'member-pass-1' });
  m[key] = { token: reg.data.token, id: reg.data.user.id, client: c };
}

before(async () => {
  srv = await startServer();
  api = client(srv.base);
  const first = await api.call('POST', 'auth/register', { email: ADMIN.email, password: ADMIN.password, full_name: 'Ada Admin' });
  admin = { token: first.data.token };
  const inv = await api.fn('createInvite', { email: 'coach@example.test', full_name: 'Cody Coach' }, admin.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: 'Cody Coach', password: 'coach-pass-1' });
  coach = { token: reg.data.token, id: reg.data.user.id };
  await member('alice', 'Alice Ames');
  await member('bob', 'Bob Burke');
});
after(() => srv?.stop());

test('gym settings: business details are public to read, admin-only to change', async () => {
  const pub = ok(await api.fn('gymProfile', {}));
  assert.equal(pub.profile.name, 'Brigade Athletic Club');
  assert.equal(pub.prefs, undefined, 'no app switches without signing in');
  assert.equal((await api.fn('saveGymProfile', { name: 'Hacked' }, m.alice.token)).code, 'forbidden');
  assert.equal((await api.fn('saveGymProfile', { name: 'Hacked' }, coach.token)).code, 'forbidden', 'coaches lack settings.manage');
  assert.equal((await api.fn('saveGymProfile', { name: '' }, admin.token)).success, false);
  assert.equal((await api.fn('saveGymProfile', { name: 'Brigade', email: 'nope' }, admin.token)).success, false);
  ok(await api.fn('saveGymProfile', { name: 'Brigade Athletic Club', short_name: 'Brigade', street: '1 Main St', city: 'York', state: 'PA', zip: '17401', phone: '555-0100', email: 'hello@example.test' }, admin.token));
  const again = ok(await api.fn('gymProfile', {}, m.alice.token));
  assert.equal(again.profile.phone, '555-0100');
  assert.equal(again.prefs.member_dms, true);
});

test('gym settings: turning off member messages and member groups', async () => {
  ok(await api.fn('chatOpenDirect', { user_id: m.bob.id }, m.alice.token), 'on by default');
  ok(await api.fn('saveAppPrefs', { member_dms: false, member_groups: false }, admin.token));
  const dm = await api.fn('chatOpenDirect', { user_id: m.bob.id }, m.alice.token);
  assert.equal(dm.success, false);
  assert.match(dm.error, /turned off/);
  ok(await api.fn('chatOpenDirect', { user_id: coach.id }, m.alice.token), 'members can still message coaches');
  assert.equal((await api.fn('chatCreateGroup', { name: 'Crew', member_ids: [m.bob.id] }, m.alice.token)).success, false);
  ok(await api.fn('chatCreateGroup', { name: 'Coach group', member_ids: [m.bob.id] }, coach.token), 'coaches still can');
  assert.equal((await api.fn('saveAppPrefs', { member_dms: true }, m.alice.token)).code, 'forbidden');
  ok(await api.fn('saveAppPrefs', { member_dms: true, member_groups: true }, admin.token));
});

test('gym settings: your own names for Rx and Modified, and hiding leaderboards from members', async () => {
  ok(await api.fn('saveAppPrefs', { rx_label: 'As Prescribed', modified_label: 'Scaled' }, admin.token));
  const today = eastern().date;
  const w = await api.create('Workout', {
    date: today, class_type_id: null, title: 'Day', status: 'published', publish_at: null, coach_notes: '',
    sections: [{ id: 's1', kind: 'metcon', title: 'Fran', description: '21-15-9', scoring: { type: 'time' }, movement_ids: [], benchmark_id: null }],
  }, admin.token);
  const r = ok(await api.fn('logScore', { workout_id: w.id, section_id: 's1', rx: true, value: { seconds: 300 } }, m.alice.token));
  assert.equal(r.score.division_label, 'As Prescribed');
  const b = ok(await api.fn('logScore', { workout_id: w.id, section_id: 's1', rx: false, value: { seconds: 200 } }, m.bob.token));
  assert.equal(b.score.division_label, 'Scaled');
  const board = ok(await api.fn('leaderboard', { workout_id: w.id }, m.alice.token));
  assert.deepEqual(board.labels, { rx: 'As Prescribed', modified: 'Scaled' });
  ok(await api.fn('saveAppPrefs', { leaderboard_members: false }, admin.token));
  assert.equal((await api.fn('leaderboard', { workout_id: w.id }, m.alice.token)).code, 'leaderboard_off');
  ok(await api.fn('leaderboard', { workout_id: w.id }, coach.token), 'staff still see it');
  const day = ok(await api.fn('todayWorkout', { date: today }, m.alice.token));
  assert.equal(day.labels.rx, 'As Prescribed');
});
