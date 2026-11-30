// Messaging: inboxes, private chats, groups, admin visibility, kids, blocks, media.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, tokenOf, ADMIN } from './server.mjs';

let srv; let api; let admin; let coach; let coach2;
const m = {};
const PW = 'member-pass-1';

async function staff(email, name) {
  const inv = await api.fn('createInvite', { email, full_name: name }, admin.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: name, password: 'coach-pass-1' });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  return { token: reg.data.token, id: reg.data.user.id, name };
}
async function member(key, name) {
  const c = await api.create('Client', { full_name: name, email: `${key}@example.test`, status: 'active' }, coach.token);
  const inv = await api.fn('createInvite', { client_id: c.id }, coach.token);
  const reg = await api.call('POST', 'auth/register', { token: tokenOf(inv.link), full_name: name, password: PW });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  m[key] = { token: reg.data.token, id: reg.data.user.id, client: c, name };
  return m[key];
}
const fn = (name, payload, who) => api.fn(name, payload, who.token);
const ok = (r, msg) => { assert.equal(r.success, true, `${msg || ''} ${r.error || JSON.stringify(r)}`); return r; };
const no = (r, msg) => { assert.equal(r.success, false, msg || JSON.stringify(r)); return r; };
const dm = async (a, b) => ok(await fn('chatOpenDirect', { user_id: b.id }, a)).conversation_id;
const send = (who, conversation_id, text, extra = {}) => fn('chatSend', { conversation_id, text, ...extra }, who);
const bodies = async (who, conversation_id) => (await fn('chatMessages', { conversation_id }, who)).messages?.map((x) => x.body);
async function upload(who, conversation_id, type, bytes = 1000, name = 'f') {
  const form = new FormData();
  form.append('conversation_id', conversation_id);
  form.append('file', new Blob([new Uint8Array(bytes)], { type }), name);
  const res = await fetch(`${srv.base}/api/chat/upload`, { method: 'POST', body: form, headers: { authorization: `Bearer ${who.token}` } });
  return { status: res.status, data: await res.json() };
}

before(async () => {
  srv = await startServer(undefined, { r2: true });
  api = client(srv.base);
  const first = await api.call('POST', 'auth/register', { email: ADMIN.email, password: ADMIN.password, full_name: 'Ada Admin' });
  admin = { token: first.data.token, id: first.data.user.id, name: 'Ada Admin' };
  coach = await staff('coach@example.test', 'Cody Coach');
  coach2 = await staff('coach2@example.test', 'Riley Rivera');
  for (const [k, n] of [['alice', 'Alice Ames'], ['bob', 'Bob Burke'], ['cara', 'Cara Cruz'], ['dan', 'Dan Diaz'], ['parent', 'Pat Parent'], ['kid', 'Kit Kid']]) await member(k, n);
  ok(await api.fn('linkGuardian', { client_id: m.kid.client.id, guardian_client_id: m.parent.client.id }, admin.token), 'link kid');
});
after(() => srv?.stop());

test('private chats: members message staff and each other; both see it in their inbox', async () => {
  const c1 = await dm(m.alice, coach);
  ok(await send(m.alice, c1, 'Hi coach'));
  ok(await send(coach, c1, 'Hi Alice'));
  assert.deepEqual(await bodies(m.alice, c1), ['Hi coach', 'Hi Alice']);
  const inbox = ok(await fn('chatInbox', {}, coach));
  const row = inbox.conversations.find((c) => c.id === c1);
  assert.equal(row.name, 'Alice Ames');
  assert.equal(row.last_preview, 'Hi Alice');
  // member to member, on by default
  const c2 = await dm(m.alice, m.bob);
  ok(await send(m.alice, c2, 'Want to partner up tomorrow?'));
  assert.equal(await dm(m.bob, m.alice), c2, 'same chat both ways');
  const unread = ok(await fn('chatUnread', {}, m.bob));
  assert.equal(unread.count, 1);
  await fn('chatMessages', { conversation_id: c2 }, m.bob);
  assert.equal((await fn('chatUnread', {}, m.bob)).count, 0, 'opening marks read');
  // outsiders can't read
  no(await fn('chatMessages', { conversation_id: c2 }, m.cara), 'cara cannot read');
  no(await send(m.cara, c2, 'sneaky'), 'cara cannot post');
  no(await fn('chatMessages', { conversation_id: c1 }, coach2), 'another coach cannot read');
});

test('admins see coach inboxes but not member-to-member chats', async () => {
  const coachChat = await dm(m.cara, coach);
  ok(await send(m.cara, coachChat, 'Can I swap to the 6am?'));
  const memberChat = await dm(m.cara, m.dan);
  ok(await send(m.cara, memberChat, 'private stuff'));
  const view = ok(await fn('chatMessages', { conversation_id: coachChat }, admin), 'admin reads a coach chat');
  assert.equal(view.viewer, true);
  assert.equal(view.can_post, false, 'read only');
  no(await send(admin, coachChat, 'butting in'), 'admin cannot post into a coach chat');
  no(await fn('chatMessages', { conversation_id: memberChat }, admin), 'admin cannot read members-only chat');
  const ci = ok(await fn('chatInbox', { as_user_id: coach.id }, admin));
  assert.ok(ci.conversations.some((c) => c.id === coachChat), 'coach inbox lists it');
  no(await fn('chatInbox', { as_user_id: m.cara.id }, admin), 'no member inbox view');
  no(await fn('chatInbox', { as_user_id: m.cara.id }, coach), 'coaches cannot view inboxes');
  // a report opens a members-only chat to admins
  ok(await fn('chatReport', { conversation_id: memberChat, reason: 'Unwanted messages' }, m.dan));
  ok(await fn('chatMessages', { conversation_id: memberChat }, admin), 'reported chat is readable');
  const reps = ok(await fn('chatReports', {}, admin));
  assert.equal(reps.reports[0].reason, 'Unwanted messages');
  no(await fn('chatReports', {}, coach));
});

test('groups: anyone creates; admins are moderators of every group; owners manage members', async () => {
  const g = ok(await fn('chatCreateGroup', { name: '6am crew', member_ids: [m.bob.id, m.cara.id] }, m.alice)).conversation_id;
  ok(await send(m.bob, g, 'See you at 6'));
  const msgs = ok(await fn('chatMessages', { conversation_id: g }, m.cara));
  const roles = Object.fromEntries(msgs.conversation.members.map((x) => [x.name, x.role]));
  assert.equal(roles['Alice Ames'], 'owner');
  assert.equal(roles['Ada Admin'], 'moderator', 'admin added as moderator');
  no(await fn('chatMessages', { conversation_id: g }, m.dan), 'non-member cannot read');
  // admin sees it, can post and moderate, muted by default, can't leave or be removed
  const ai = ok(await fn('chatInbox', {}, admin));
  const row = ai.conversations.find((c) => c.id === g);
  assert.equal(row.my_role, 'moderator');
  assert.equal(row.muted, true);
  ok(await send(admin, g, 'Keep it friendly, crew'));
  no(await fn('chatLeave', { conversation_id: g }, admin));
  no(await fn('chatUpdateGroup', { conversation_id: g, remove_ids: [admin.id] }, m.alice));
  const bobMsg = (await fn('chatMessages', { conversation_id: g }, admin)).messages.find((x) => x.body === 'See you at 6');
  ok(await fn('chatDelete', { message_id: bobMsg.id }, admin), 'moderator deletes');
  assert.ok(!(await bodies(m.cara, g)).includes('See you at 6'));
  // members can't manage; owner can
  no(await fn('chatUpdateGroup', { conversation_id: g, add_ids: [m.dan.id] }, m.bob));
  ok(await fn('chatUpdateGroup', { conversation_id: g, add_ids: [m.dan.id], name: '6am crew 💪' }, m.alice));
  ok(await fn('chatMessages', { conversation_id: g }, m.dan));
  ok(await fn('chatUpdateGroup', { conversation_id: g, remove_ids: [m.dan.id] }, m.alice));
  no(await fn('chatMessages', { conversation_id: g }, m.dan), 'removed member loses access');
  // an admin who signs up after the group exists still gets moderator (synced on inbox)
  ok(await fn('chatLeave', { conversation_id: g }, m.bob));
  no(await send(m.bob, g, 'back?'));
});

test('kids: only staff and their own parents; parents and staff can add them to groups', async () => {
  no(await fn('chatOpenDirect', { user_id: m.kid.id }, m.alice), 'other member cannot DM a kid');
  no(await fn('chatOpenDirect', { user_id: m.alice.id }, m.kid), 'kid cannot DM another member');
  await dm(m.kid, coach);
  await dm(m.parent, m.kid);
  await dm(m.kid, m.parent);
  no(await fn('chatCreateGroup', { name: 'Kids', member_ids: [m.kid.id] }, m.alice), 'member cannot add a kid');
  ok(await fn('chatCreateGroup', { name: 'Family', member_ids: [m.kid.id] }, m.parent), 'parent can');
  ok(await fn('chatCreateGroup', { name: 'Teens', member_ids: [m.kid.id] }, coach), 'coach can');
  const people = ok(await fn('chatPeople', {}, m.alice)).people.map((p) => p.name);
  assert.ok(!people.includes('Kit Kid'), 'kid hidden from member people list');
  assert.ok(people.includes('Bob Burke') && people.includes('Cody Coach'));
});

test('blocking and turning off member messages', async () => {
  const c = await dm(m.dan, m.bob);
  ok(await fn('chatSettings', { block: { user_id: m.dan.id, blocked: true } }, m.bob));
  no(await send(m.dan, c, 'hello?'), 'blocked');
  no(await fn('chatSettings', { block: { user_id: coach.id, blocked: true } }, m.bob), 'cannot block staff');
  ok(await fn('chatSettings', { block: { user_id: m.dan.id, blocked: false } }, m.bob));
  ok(await send(m.dan, c, 'hello again'));
  const s = ok(await fn('chatSettings', { member_dms: false }, m.cara));
  assert.equal(s.member_dms, false);
  no(await fn('chatOpenDirect', { user_id: m.cara.id }, m.dan), 'cara is not taking member messages');
  ok(await fn('chatOpenDirect', { user_id: m.cara.id }, coach), 'staff still can');
  ok(await fn('chatSettings', { member_dms: true }, m.cara));
});

test('edit, react, delete own; others cannot', async () => {
  const c = await dm(m.alice, coach2);
  const sent = ok(await send(m.alice, c, 'typo hree')).message;
  ok(await fn('chatEdit', { message_id: sent.id, text: 'typo here' }, m.alice));
  no(await fn('chatEdit', { message_id: sent.id, text: 'hacked' }, coach2));
  ok(await fn('chatReact', { message_id: sent.id, emoji: '👍' }, coach2));
  const after1 = (await fn('chatMessages', { conversation_id: c }, m.alice)).messages[0];
  assert.equal(after1.body, 'typo here');
  assert.ok(after1.edited_date);
  assert.deepEqual(after1.reactions['👍'], [coach2.id]);
  no(await fn('chatDelete', { message_id: sent.id }, coach2), 'not own and not a moderator');
  ok(await fn('chatDelete', { message_id: sent.id }, m.alice));
  const gone = (await fn('chatMessages', { conversation_id: c }, m.alice)).messages[0];
  assert.equal(gone.deleted, true);
  assert.equal(gone.body, '');
});

test('photos, videos and voice: upload to a chat, private signed links, limits', async () => {
  const c = await dm(m.bob, coach);
  const up = await upload(m.bob, c, 'image/jpeg', 5000, 'squat.jpg');
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const voice = await upload(m.bob, c, 'audio/webm', 3000, 'voice.webm');
  assert.equal(voice.status, 200);
  const sent = ok(await send(m.bob, c, '', { attachments: [{ key: up.data.key }, { key: voice.data.key, duration: 4 }] }));
  assert.equal(sent.message.attachments[0].kind, 'image');
  assert.equal(sent.message.attachments[1].kind, 'audio');
  const url = (await fn('chatMessages', { conversation_id: c }, coach)).messages.at(-1).attachments[0].url;
  const got = await fetch(url);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  assert.equal((await got.arrayBuffer()).byteLength, 5000);
  const ranged = await fetch(url, { headers: { range: 'bytes=0-99' } });
  assert.equal(ranged.status, 206);
  assert.equal((await ranged.arrayBuffer()).byteLength, 100);
  const tampered = url.replace(/s=[^&]+/, 's=AAAA');
  assert.equal((await fetch(tampered)).status, 403, 'bad signature');
  const raw = `${srv.base}/api/files/${up.data.key}`;
  const viaOld = await fetch(raw);
  assert.notEqual(viaOld.status, 200, 'not readable through the public file route');
  // limits and access
  assert.equal((await upload(m.bob, c, 'application/pdf')).status, 400, 'only media');
  assert.equal((await upload(m.cara, c, 'image/png')).status, 404, 'not in the chat');
  const other = await dm(m.cara, coach);
  no(await send(m.cara, other, '', { attachments: [{ key: up.data.key }] }), 'cannot reuse a file from another chat');
  const inbox = await fn('chatInbox', {}, coach);
  assert.equal(inbox.conversations.find((x) => x.id === c).last_preview, '📷 Photo');
});
