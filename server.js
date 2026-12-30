const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

const RECONNECT_GRACE_MS = 45000;
const INVITE_TTL_MS = 10 * 60 * 1000;
const MAX_SESSIONS = 1000;
const TOKEN_RE = /^[0-9a-f]{32}$/;
const secret = () => crypto.randomBytes(16).toString('hex');
const normalise = value => typeof value === 'string' ? value.trim().toLowerCase().replace(/[- ]/g, '') : '';
function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const hash = value => crypto.createHash('sha256').update(value).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
}
function createServer({ appOrigin = process.env.APP_ORIGIN, monitorToken = process.env.MONITOR_TOKEN,
  reconnectGraceMs = RECONNECT_GRACE_MS, inviteTtlMs = INVITE_TTL_MS, attemptLimit = 12,
  attemptWindowMs = 60000, now = Date.now } = {}) {
  const app = express();
  const httpServer = http.createServer(app);
  function permittedOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // native/local clients still need an invite or monitor credential.
    try {
      const url = new URL(origin);
      return appOrigin ? url.origin === new URL(appOrigin).origin :
        ['http:', 'https:'].includes(url.protocol) && url.host === req.headers.host;
    } catch (_) { return false; }
  }
  const io = new Server(httpServer, {
    allowRequest: (req, cb) => cb(null, permittedOrigin(req)),
    maxHttpBufferSize: 256 * 1024
  });
  const sessions = new Map();
  const attempts = new Map();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    next();
  });
  // Serve exactly the pinned browser assets; do not expose node_modules wholesale.
  app.get('/vendor/lucide.min.js', (_req, res) => res.sendFile(path.join(__dirname, 'node_modules/lucide/dist/umd/lucide.min.js')));
  app.get('/vendor/qrcode.min.js', (_req, res) => res.sendFile(path.join(__dirname, 'node_modules/qrcodejs/qrcode.min.js')));
  // Only this dedicated entry point loads Telegram's official SDK or permits
  // Telegram Web framing. The ordinary site retains its DENY header.
  const miniAppHtml = fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8')
    .replace('<!-- FASTCALLY_MINI_APP_SDK -->', '<script src="https://telegram.org/js/telegram-web-app.js?65"></script>');
  app.get('/miniapp', (_req, res) => {
    res.removeHeader('X-Frame-Options');
    res.set('Content-Security-Policy', "frame-ancestors https://web.telegram.org; script-src 'self' https://telegram.org");
    res.set('Permissions-Policy', 'camera=(self), microphone=(self)');
    res.set('Cache-Control', 'no-store');
    res.type('html').send(miniAppHtml);
  });
  app.use(express.static(path.join(__dirname, 'public')));

  function sessionList() {
    return [...sessions.values()].map(session => ({
      id: session.id,
      participants: Number(Boolean(session.creator.socketId)) + Number(Boolean(session.participant?.socketId)),
      createdAt: session.createdAt
    }));
  }
  const monitors = io.of('/monitor');
  monitors.use((socket, next) => {
    if (!monitorToken || monitorToken.length < 32 || !sameSecret(socket.handshake.auth?.token, monitorToken)) {
      return next(new Error('Unauthorized'));
    }
    next();
  });
  monitors.on('connection', socket => socket.emit('sessions-updated', sessionList()));
  const notify = () => monitors.emit('sessions-updated', sessionList());
  function respond(callback, result) { if (typeof callback === 'function') callback(result); }
  function fail(callback, error = 'Сессия не найдена') { respond(callback, { error }); }
  function allowance(socket) {
    const time = now();
    // Use transport address, not untrusted X-Forwarded-For. A trusted tunnel can share this quota.
    const key = socket.handshake.address || 'unknown';
    let bucket = attempts.get(key);
    if (!bucket || bucket.until <= time) {
      if (attempts.size >= 10000) {
        for (const [address, entry] of attempts) if (entry.until <= time) attempts.delete(address);
        if (attempts.size >= 10000) return false;
      }
      bucket = { count: 0, until: time + attemptWindowMs };
      attempts.set(key, bucket);
    }
    return ++bucket.count <= attemptLimit;
  }
  function membership(socket) {
    const session = sessions.get(socket.data.code);
    const role = socket.data.role;
    if (!session || !role || session[role]?.socketId !== socket.id) return null;
    return { session, role, peer: session[role === 'creator' ? 'participant' : 'creator'] };
  }
  function attach(socket, session, role) {
    session[role].socketId = socket.id;
    socket.data.code = session.code;
    socket.data.role = role;
  }
  function remove(session, emitEnded = true) {
    clearTimeout(session.inviteTimer);
    for (const role of ['creator', 'participant']) {
      const member = session[role];
      clearTimeout(member?.timer);
      const peer = member?.socketId && io.sockets.sockets.get(member.socketId);
      if (peer && peer.data.code === session.code) {
        delete peer.data.code;
        delete peer.data.role;
        if (emitEnded) peer.emit('call-ended');
      }
    }
    sessions.delete(session.code);
    notify();
  }

  io.on('connection', socket => {
    socket.on('create-session', callback => {
      if (!allowance(socket)) return fail(callback, 'Слишком много попыток');
      if (membership(socket) || sessions.size >= MAX_SESSIONS) return fail(callback);
      let code;
      do code = secret(); while (sessions.has(code));
      const session = { code, id: secret(), creator: { token: secret(), socketId: socket.id }, participant: null,
        createdAt: new Date(now()).toISOString(), inviteExpires: now() + inviteTtlMs };
      sessions.set(code, session);
      attach(socket, session, 'creator');
      session.inviteTimer = setTimeout(() => {
        if (sessions.get(code) === session && !session.participant) remove(session);
      }, inviteTtlMs);
      session.inviteTimer.unref();
      respond(callback, { code, resumeToken: session.creator.token });
      notify();
    });

    socket.on('join-session', (rawCode, callback) => {
      if (!allowance(socket)) return fail(callback, 'Слишком много попыток');
      if (membership(socket)) return fail(callback);
      const code = normalise(rawCode);
      const session = TOKEN_RE.test(code) && sessions.get(code);
      // Once used, the invite is no longer accepted, even during a participant disconnect.
      if (!session || session.participant || !session.creator.socketId || session.inviteExpires <= now()) return fail(callback);
      session.participant = { token: secret(), socketId: socket.id };
      clearTimeout(session.inviteTimer);
      attach(socket, session, 'participant');
      respond(callback, { success: true, targetId: session.creator.socketId, resumeToken: session.participant.token });
      io.to(session.creator.socketId).emit('user-joined', { participantId: socket.id });
      notify();
    });

    socket.on('rejoin-session', (rawCode, token, callback) => {
      if (!allowance(socket)) return fail(callback, 'Слишком много попыток');
      const existing = membership(socket);
      const code = normalise(rawCode);
      const session = TOKEN_RE.test(code) && sessions.get(code);
      if (!session || (existing && existing.session !== session)) return fail(callback);
      const role = ['creator', 'participant'].find(role => sameSecret(token, session[role]?.token));
      if (!role || (existing && existing.role !== role)) return fail(callback);
      const member = session[role];
      // A valid credential can resume only its own vacant slot; never displace a live socket.
      if (member.socketId && member.socketId !== socket.id) return fail(callback);
      clearTimeout(member.timer);
      member.timer = null;
      attach(socket, session, role);
      const peerRole = role === 'creator' ? 'participant' : 'creator';
      const peerId = session[peerRole]?.socketId || null;
      respond(callback, { success: true, targetId: peerId });
      if (peerId) io.to(peerId).emit('peer-rejoined', { participantId: socket.id });
      notify();
    });

    for (const [event, field] of [['offer', 'offer'], ['answer', 'answer'], ['ice-candidate', 'candidate']]) {
      socket.on(event, (data = {}) => {
        const found = membership(socket);
        if (!found || !data || typeof data !== 'object' || !found.peer?.socketId ||
            data.target !== found.peer.socketId || !data[field] || typeof data[field] !== 'object') return;
        io.to(found.peer.socketId).emit(event, { [field]: data[field], sender: socket.id });
      });
    }
    socket.on('end-call', () => {
      const found = membership(socket);
      if (found) remove(found.session);
    });
    socket.on('disconnect', () => {
      const found = membership(socket);
      if (!found) return;
      const { session, role } = found;
      const member = session[role];
      member.socketId = null;
      member.timer = setTimeout(() => {
        if (sessions.get(session.code) === session && !member.socketId) remove(session);
      }, reconnectGraceMs);
      member.timer.unref();
      notify();
    });
  });

  httpServer.on('close', () => {
    for (const session of sessions.values()) remove(session, false);
  });
  return { app, httpServer, io };
}
if (require.main === module) {
  const port = process.env.PORT || 3000;
  createServer().httpServer.listen(port, '0.0.0.0', () => {
    console.log(`FastCally listening on port ${port}`);
  });
}
module.exports = { createServer };
