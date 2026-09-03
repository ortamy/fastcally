const socket = io();
const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }, { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
    { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
    { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' }
  ]
};
let localStream = null, peerConnection = null, currentCode = null, isCreator = false, targetId = null;
const $ = (id) => document.getElementById(id);

function refreshIcons() { if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': 1.5 } }); }
function showScreen(screen) { document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('active', el.id === `${screen}-screen`)); refreshIcons(); }
let notificationTimer;
function showNotification(msg) { const el = $('notification'); el.textContent = msg; el.classList.add('show'); clearTimeout(notificationTimer); notificationTimer = setTimeout(() => el.classList.remove('show'), 3000); }
async function getMedia() {
  if (localStream) return localStream;
  try { localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); $('local-video').srcObject = localStream; return localStream; }
  catch (error) { showNotification('Не удалось получить доступ к камере и микрофону'); throw error; }
}
function createPeerConnection() {
  if (peerConnection) return peerConnection;
  peerConnection = new RTCPeerConnection(rtcConfig);
  localStream?.getTracks().forEach((track) => peerConnection.addTrack(track, localStream));
  peerConnection.onicecandidate = ({ candidate }) => { if (candidate && targetId) socket.emit('ice-candidate', { target: targetId, candidate }); };
  peerConnection.ontrack = ({ streams }) => { $('remote-video').srcObject = streams[0]; $('video-placeholder').style.display = 'none'; };
  peerConnection.onconnectionstatechange = () => { if (['disconnected', 'failed', 'closed'].includes(peerConnection.connectionState)) endCall(false); };
  return peerConnection;
}
async function startOffer() { const pc = createPeerConnection(); const offer = await pc.createOffer(); await pc.setLocalDescription(offer); socket.emit('offer', { target: targetId, offer }); showScreen('call'); }
function endCall(notifyServer = true) { if (notifyServer && currentCode) socket.emit('end-call'); peerConnection?.close(); peerConnection = null; localStream?.getTracks().forEach((track) => track.stop()); localStream = null; $('local-video').srcObject = null; $('remote-video').srcObject = null; $('video-placeholder').style.display = ''; currentCode = null; targetId = null; isCreator = false; $('mic-button').style.opacity = '1'; $('camera-button').style.opacity = '1'; showScreen('setup'); }

$('create-button').onclick = async () => { try { await getMedia(); isCreator = true; socket.emit('create-session', ({ code }) => { currentCode = code; $('session-code').textContent = code; showScreen('waiting'); }); } catch (_) {} };
$('join-button').onclick = async () => { const code = $('code-input').value.trim(); if (!/^\d{4}$/.test(code)) return showNotification('Введите 4-значный код'); try { await getMedia(); socket.emit('join-session', code, (result) => { if (result.error) return showNotification(result.error); currentCode = code; targetId = result.targetId; showScreen('call'); createPeerConnection(); }); } catch (_) {} };
$('cancel-button').onclick = () => endCall(); $('hangup-button').onclick = () => endCall();
$('mic-button').onclick = () => { const track = localStream?.getAudioTracks()[0]; if (track) { track.enabled = !track.enabled; $('mic-button').style.opacity = track.enabled ? '1' : '.45'; } };
$('camera-button').onclick = () => { const track = localStream?.getVideoTracks()[0]; if (track) { track.enabled = !track.enabled; $('camera-button').style.opacity = track.enabled ? '1' : '.45'; } };

socket.on('user-joined', async ({ participantId }) => { targetId = participantId; try { await startOffer(); } catch (_) { showNotification('Не удалось начать звонок'); } });
socket.on('offer', async ({ offer, sender }) => { targetId = sender; const pc = createPeerConnection(); try { await pc.setRemoteDescription(offer); const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); socket.emit('answer', { target: targetId, answer }); showScreen('call'); } catch (_) { showNotification('Ошибка соединения'); } });
socket.on('answer', async ({ answer }) => { if (peerConnection) await peerConnection.setRemoteDescription(answer); });
socket.on('ice-candidate', async ({ candidate }) => { try { if (peerConnection) await peerConnection.addIceCandidate(candidate); } catch (_) {} });
socket.on('call-ended', () => { showNotification('Собеседник завершил звонок'); endCall(false); });
window.addEventListener('beforeunload', () => { if (currentCode) socket.emit('end-call'); });
refreshIcons();