const { test } = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server');
const delay = ms => new Promise(r => setTimeout(r, ms));
const event = (client, name) => new Promise(r => client.once(name, r));
const request = (client, name, ...args) => client.timeout(2000).emitWithAck(name, ...args);
async function fixture(t, options = {}) {
  const { io, httpServer } = createServer({ attemptLimit: 100, ...options });
  await new Promise(r => httpServer.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + httpServer.address().port;
  const clients = [];
  t.after(async () => {
    for (const c of clients) c.disconnect();
    await new Promise(r => io.close(r));
  });
  async function client({ namespace = '', auth, origin } = {}) {
    const c = connect(url + namespace, { transports: ['websocket'], reconnection: false,
      autoConnect: false, auth, extraHeaders: origin ? { Origin: origin } : undefined });
    clients.push(c);
    const result = new Promise((resolve, reject) => {
      c.once('connect', () => resolve(c));
      c.once('connect_error', reject);
    });
    c.connect();
    return result;
  }
  return { client };
}
test('cryptographic invite, a single use, and distinct private resume credentials', async t => {
  const { client } = await fixture(t);
  const a = await client(), b = await client(), stranger = await client();
  const invite = await request(a, 'create-session');
  assert.match(invite.code, /^[0-9a-f]{32}$/);
  assert.match(invite.resumeToken, /^[0-9a-f]{32}$/);
  assert.notEqual(invite.code, invite.resumeToken);
  assert.ok((await request(stranger, 'join-session', '1234')).error);
  const joined = await request(b, 'join-session', invite.code);
  assert.equal(joined.success, true);
  assert.equal(joined.targetId, a.id);
  assert.notEqual(joined.resumeToken, invite.resumeToken);
  assert.ok((await request(stranger, 'join-session', invite.code)).error);
  assert.ok((await request(b, 'create-session')).error);
});
test('no arbitrary-target or cross-session signaling; exact peer and field only', async t => {
  const { client } = await fixture(t);
  const a = await client(), b = await client(), c = await client(), d = await client();
  const x = await request(a, 'create-session'), y = await request(c, 'create-session');
  await request(b, 'join-session', x.code);
  await request(d, 'join-session', y.code);
  let leaked = 0;
  c.on('offer', () => leaked++); b.on('ice-candidate', () => leaked++);
  a.emit('offer', { target: c.id, offer: { type:'offer' } });
  d.emit('ice-candidate', { target:b.id, candidate:{} });
  const offer = event(b, 'offer');
  a.emit('offer', { target:b.id, sender:'forged', extra:'private', offer: { type:'offer' } });
  assert.deepEqual(await offer, { sender:a.id, offer: { type:'offer' } });
  await delay(50);
  assert.equal(leaked, 0);
});
test('rejoin rejects public invite and role spoof; cannot displace an active peer', async t => {
  const { client } = await fixture(t);
  const a = await client(), b = await client(), c = await client();
  const x = await request(a, 'create-session');
  const y = await request(b, 'join-session', x.code);
  for (const fake of [x.code, 'creator', 'participant', x.resumeToken, y.resumeToken]) {
    assert.ok((await request(c, 'rejoin-session', x.code, fake)).error);
  }
  b.disconnect();
  await delay(50);
  assert.ok((await request(c, 'join-session', x.code)).error);
  assert.ok((await request(c, 'rejoin-session', x.code, 'participant')).error);
  const changed = event(a, 'peer-rejoined');
  assert.equal((await request(c, 'rejoin-session', x.code, y.resumeToken)).success, true);
  assert.deepEqual(await changed, { participantId:c.id });
  const answer = event(a,'answer');
  c.emit('answer', {target:a.id, answer:{type:'answer'}});
  assert.equal((await answer).sender,c.id);
});
test('invites expire, disconnected pair grace ends session, outsider cannot end call', async t => {
  const { client } = await fixture(t, { inviteTtlMs: 100, reconnectGraceMs: 120 });
  const a = await client(), b = await client(), c = await client();
  const ended = event(a,'call-ended');
  const first = await request(a,'create-session');
  await ended;
  assert.ok((await request(b,'join-session',first.code)).error);
  const second = await request(a,'create-session');
  await request(b,'join-session',second.code);
  c.emit('end-call');
  const done = event(a,'call-ended');
  b.disconnect();
  await done;
  assert.ok((await request(c,'join-session',second.code)).error);
});
test('join rate limit shared across reconnecting sockets; window resets', async t => {
  let now = Date.now();
  const { client } = await fixture(t, { attemptLimit: 2, now: () => now });
  const a = await client(), b = await client();
  await request(a,'join-session','x');
  await request(b,'join-session','x');
  const c = await client();
  assert.match((await request(c,'join-session','x')).error,/много попыток/);
  now += 60001;
  assert.match((await request(c,'join-session','x')).error,/не найдена/);
});
test('monitor requires configured credential and never exposes invite or tokens', async t => {
  const token = 'x'.repeat(40);
  const { client } = await fixture(t, { monitorToken: token });
  await assert.rejects(client({namespace:'/monitor'}), /Unauthorized/);
  await assert.rejects(client({namespace:'/monitor', auth:{token:'bad'}}), /Unauthorized/);
  const a = await client(), viewer = await client({namespace:'/monitor',auth:{token}});
  const updated = event(viewer,'sessions-updated');
  const x = await request(a,'create-session');
  const rows = await updated;
  assert.equal(rows.length,1);
  assert.deepEqual(Object.keys(rows[0]).sort(),['createdAt','id','participants']);
  assert.notEqual(rows[0].id,x.code);
  assert.equal(JSON.stringify(rows).includes(x.resumeToken),false);
  let leaked = false;
  a.on('sessions-updated', () => leaked = true);
  a.emit('monitor-connect');
  await delay(50);
  assert.equal(leaked,false);
});
test('foreign browser origins rejected; same configured origin allowed', async t => {
  const { client } = await fixture(t, {appOrigin:'https://example.test'});
  await assert.rejects(client({origin:'https://evil.test'}));
  assert.ok((await client({origin:'https://example.test'})).connected);
});
test('public page has local pinned script endpoints and no secret-bearing query links', async t => {
  const { httpServer, io } = createServer();
  await new Promise(r => httpServer.listen(0,'127.0.0.1',r));
  t.after(() => new Promise(r => io.close(r)));
  const root = 'http://127.0.0.1:' + httpServer.address().port;
  const page = await fetch(root);
  assert.equal(page.status,200);
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  const html = await page.text();
  assert.doesNotMatch(html, /<script[^>]+src="https?:/);
  for (const file of ['/vendor/lucide.min.js','/vendor/qrcode.min.js','/client.js']) {
    const result = await fetch(root + file);
    assert.equal(result.status, 200);
    assert.ok((await result.text()).length > 100);
  }
  const client=await (await fetch(root+'/client.js')).text();
  assert.match(client,/url\.hash = 'join=' \+ code/);
  assert.doesNotMatch(client,/url\.searchParams\.set\('join'/);
});
