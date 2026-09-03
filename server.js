const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, { cors: { origin: '*', methods: ['GET', 'POST'] } });
const sessions = new Map();

app.use(express.static(path.join(__dirname, 'public')));

function sessionList() {
  return [...sessions.entries()].map(([code, session]) => ({
    code,
    participants: session.participants.length,
    createdAt: session.createdAt
  }));
}

function notifyMonitors() {
  io.to('monitors').emit('sessions-updated', sessionList());
}

function findSessionBySocket(socketId) {
  for (const [code, session] of sessions) {
    if (session.participants.includes(socketId)) return { code, session };
  }
  return null;
}

function generateCode() {
  let code;
  do code = String(Math.floor(1000 + Math.random() * 9000));
  while (sessions.has(code));
  return code;
}

io.on('connection', (socket) => {
  socket.on('create-session', (callback) => {
    const code = generateCode();
    sessions.set(code, { creator: socket.id, participants: [socket.id], createdAt: new Date().toISOString() });
    socket.join(`session:${code}`);
    if (typeof callback === 'function') callback({ code });
    notifyMonitors();
  });

  socket.on('join-session', (rawCode, callback) => {
    const code = String(rawCode || '').trim();
    const session = sessions.get(code);
    if (!session) return typeof callback === 'function' && callback({ error: 'Сессия не найдена' });
    if (session.participants.length >= 2) return typeof callback === 'function' && callback({ error: 'Сессия уже занята' });
    session.participants.push(socket.id);
    socket.join(`session:${code}`);
    if (typeof callback === 'function') callback({ success: true, targetId: session.creator });
    io.to(session.creator).emit('user-joined', { participantId: socket.id });
    notifyMonitors();
  });

  for (const event of ['offer', 'answer', 'ice-candidate']) {
    socket.on(event, (data = {}) => {
      if (data.target) io.to(data.target).emit(event, { ...data, sender: socket.id });
    });
  }

  socket.on('end-call', () => {
    const found = findSessionBySocket(socket.id);
    if (!found) return;
    io.to(`session:${found.code}`).emit('call-ended');
    sessions.delete(found.code);
    notifyMonitors();
  });

  socket.on('monitor-connect', () => {
    socket.join('monitors');
    socket.emit('sessions-updated', sessionList());
  });

  socket.on('disconnect', () => {
    const found = findSessionBySocket(socket.id);
    if (!found) return;
    const { code, session } = found;
    session.participants = session.participants.filter((id) => id !== socket.id);
    if (session.creator === socket.id || session.participants.length === 0) {
      io.to(`session:${code}`).emit('call-ended');
      sessions.delete(code);
    } else {
      io.to(`session:${code}`).emit('call-ended');
    }
    notifyMonitors();
  });
});

httpServer.listen(PORT, () => console.log(`✅ Сервер запущен на порту ${PORT}`));