const socket = io();

// STUN помогает браузерам обнаружить публичные адреса при подключении через tunnel.
// Для сетей с жёстким NAT дополнительно потребуется TURN-сервер.
const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }
  ]
};
let localStream = null, peerConnection = null, currentCode = null, isCreator = false, targetId = null;
let pendingIceCandidates = [], disconnectedTimer = null, reconnectTimer = null;
const $ = (id) => document.getElementById(id);

const translations = {
  ru: { subtitle: 'автономные видеозвонки', createCall: 'Создать звонок', or: 'или', partnerCode: 'Код собеседника', connect: 'Подключиться', privacy: 'Приватно · быстро · без аккаунта', sessionCreated: 'Сессия создана', waitingForPartner: 'Ждём собеседника<span class="loading-dots">...</span>', shareCode: 'Отправьте этот код человеку,<br>с которым хотите поговорить', downloadQr: 'Скачать QR', cancelCall: 'Отменить звонок', live: 'В эфире', secure: 'Защищено', waitingVideo: 'Ожидание видео...', microphone: 'Микрофон', camera: 'Камера', end: 'Завершить', codeAria: 'Четырёхзначный код', callAria: 'Видеозвонок', invalidCode: 'Введите 4-значный код', mediaError: 'Не удалось получить доступ к камере и микрофону', startError: 'Не удалось начать звонок', connectionError: 'Ошибка соединения', partnerEnded: 'Собеседник завершил звонок', codeFilled: 'Код подставлен. Нажмите Подключиться', sessionNotFound: 'Сессия не найдена', sessionOccupied: 'Сессия уже занята' },
  en: { subtitle: 'private video calls', createCall: 'Create a call', or: 'or', partnerCode: 'Partner code', connect: 'Connect', privacy: 'Private · fast · no account', sessionCreated: 'Session created', waitingForPartner: 'Waiting for your partner<span class="loading-dots">...</span>', shareCode: 'Send this code to the person<br>you want to talk to', downloadQr: 'Download QR', cancelCall: 'Cancel call', live: 'Live', secure: 'Secure', waitingVideo: 'Waiting for video...', microphone: 'Microphone', camera: 'Camera', end: 'End call', codeAria: 'Four-digit code', callAria: 'Video call', invalidCode: 'Enter a 4-digit code', mediaError: 'Could not access the camera and microphone', startError: 'Could not start the call', connectionError: 'Connection error', partnerEnded: 'Your partner ended the call', codeFilled: 'Code filled in. Press Connect', sessionNotFound: 'Session not found', sessionOccupied: 'Session is already occupied' }
};
let language = localStorage.getItem('fastcally-language') || 'ru';
function t(key) { return translations[language][key]; }
function translateServerError(error) { return { 'Сессия не найдена': t('sessionNotFound'), 'Сессия уже занята': t('sessionOccupied') }[error] || error; }
function applyLanguage() {
  document.documentElement.lang = language;
  document.title = language === 'en' ? 'fastcally — video calls' : 'fastcally — видеозвонки';
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.innerHTML = t(el.dataset.i18n); });
  $('code-input').setAttribute('aria-label', t('codeAria'));
  $('call-screen').setAttribute('aria-label', t('callAria'));
  $('mic-button').setAttribute('aria-label', t('microphone'));
  $('camera-button').setAttribute('aria-label', t('camera'));
  $('hangup-button').setAttribute('aria-label', t('end'));
  document.querySelectorAll('[data-language]').forEach((button) => button.classList.toggle('active', button.dataset.language === language));
}
document.querySelectorAll('[data-language]').forEach((button) => button.onclick = () => { language = button.dataset.language; localStorage.setItem('fastcally-language', language); applyLanguage(); });

function refreshIcons() { if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': 1.5 } }); }
function showScreen(screen) { document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('active', el.id === `${screen}-screen`)); document.querySelector('.app-shell')?.classList.toggle('call-mode', screen === 'call'); refreshIcons(); }
let notificationTimer;
function showNotification(msg) { const el = $('notification'); el.textContent = msg; el.classList.add('show'); clearTimeout(notificationTimer); notificationTimer = setTimeout(() => el.classList.remove('show'), 3000); }
async function getMedia() {
  if (localStream) return localStream;
  try { localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); $('local-video').srcObject = localStream; return localStream; }
  catch (error) { showNotification(t('mediaError')); throw error; }
}
function getJoinUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('join', code);
  return url.toString();
}
function clearQrCode() {
  $('session-qr').replaceChildren();
}
function generateQrCode(code) {
  clearQrCode();
  new QRCode($('session-qr'), { text: getJoinUrl(code), width: 160, height: 160, correctLevel: QRCode.CorrectLevel.M });
}
function downloadQrCode() {
  const qr = $('session-qr');
  const canvas = qr.querySelector('canvas');
  const image = qr.querySelector('img');
  const link = document.createElement('a');
  link.download = `fastcally-${currentCode || 'qr'}.png`;
  link.href = canvas ? canvas.toDataURL('image/png') : image?.src || '';
  if (link.href) link.click();
}
function createPeerConnection() {
  if (peerConnection) return peerConnection;
  peerConnection = new RTCPeerConnection(rtcConfig);
  localStream?.getTracks().forEach((track) => peerConnection.addTrack(track, localStream));
  peerConnection.onicecandidate = ({ candidate }) => { if (candidate && targetId) socket.emit('ice-candidate', { target: targetId, candidate }); };
  peerConnection.ontrack = ({ streams }) => { $('remote-video').srcObject = streams[0]; $('video-placeholder').style.display = 'none'; };
  peerConnection.oniceconnectionstatechange = () => {
    console.info('[WebRTC] ICE state:', peerConnection.iceConnectionState);
  };
  peerConnection.onconnectionstatechange = () => {
    console.info('[WebRTC] connection state:', peerConnection.connectionState);
    if (peerConnection.connectionState === 'connected') {
      clearTimeout(disconnectedTimer);
      disconnectedTimer = null;
    } else if (peerConnection.connectionState === 'disconnected') {
      clearTimeout(disconnectedTimer);
      disconnectedTimer = setTimeout(() => {
        if (peerConnection?.connectionState === 'disconnected') endCall(false);
      }, 45000);
    } else if (peerConnection.connectionState === 'failed') {
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(async () => {
        if (!peerConnection || !targetId || peerConnection.connectionState !== 'failed') return;
        try {
          const offer = await peerConnection.createOffer({ iceRestart: true });
          await peerConnection.setLocalDescription(offer);
          socket.emit('offer', { target: targetId, offer });
          console.info('[WebRTC] ICE restart requested');
        } catch (error) {
          console.warn('[WebRTC] ICE restart failed:', error);
        }
      }, 1000);
    }
  };
  return peerConnection;
}
async function flushIceCandidates() {
  if (!peerConnection?.remoteDescription) return;
  const candidates = pendingIceCandidates.splice(0);
  for (const candidate of candidates) {
    try { await peerConnection.addIceCandidate(candidate); } catch (_) {}
  }
}
async function startOffer() { const pc = createPeerConnection(); const offer = await pc.createOffer(); await pc.setLocalDescription(offer); socket.emit('offer', { target: targetId, offer }); showScreen('call'); }
function endCall(notifyServer = true) { if (notifyServer && currentCode) socket.emit('end-call'); clearTimeout(disconnectedTimer); clearTimeout(reconnectTimer); disconnectedTimer = null; reconnectTimer = null; pendingIceCandidates = []; peerConnection?.close(); peerConnection = null; localStream?.getTracks().forEach((track) => track.stop()); localStream = null; $('local-video').srcObject = null; $('remote-video').srcObject = null; $('video-placeholder').style.display = ''; clearQrCode(); currentCode = null; targetId = null; isCreator = false; $('mic-button').style.opacity = '1'; $('camera-button').style.opacity = '1'; showScreen('setup'); }

$('create-button').onclick = async () => { try { await getMedia(); isCreator = true; clearQrCode(); socket.emit('create-session', ({ code }) => { currentCode = code; $('session-code').textContent = code; generateQrCode(code); showScreen('waiting'); }); } catch (_) {} };
$('join-button').onclick = async () => { const code = $('code-input').value.trim(); if (!/^\d{4}$/.test(code)) return showNotification(t('invalidCode')); try { await getMedia(); socket.emit('join-session', code, (result) => { if (result.error) return showNotification(translateServerError(result.error)); currentCode = code; targetId = result.targetId; showScreen('call'); createPeerConnection(); }); } catch (_) {} };
$('download-qr-button').onclick = downloadQrCode;
$('cancel-button').onclick = () => endCall(); $('hangup-button').onclick = () => endCall();
$('mic-button').onclick = () => { const track = localStream?.getAudioTracks()[0]; if (track) { track.enabled = !track.enabled; $('mic-button').style.opacity = track.enabled ? '1' : '.45'; } };
$('camera-button').onclick = () => { const track = localStream?.getVideoTracks()[0]; if (track) { track.enabled = !track.enabled; $('camera-button').style.opacity = track.enabled ? '1' : '.45'; } };

socket.on('user-joined', async ({ participantId }) => { targetId = participantId; try { await startOffer(); } catch (_) { showNotification(t('startError')); } });
socket.on('offer', async ({ offer, sender }) => { targetId = sender; const pc = createPeerConnection(); try { await pc.setRemoteDescription(offer); await flushIceCandidates(); const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); socket.emit('answer', { target: targetId, answer }); showScreen('call'); } catch (_) { showNotification(t('connectionError')); } });
socket.on('answer', async ({ answer }) => { if (peerConnection) { await peerConnection.setRemoteDescription(answer); await flushIceCandidates(); } });
socket.on('ice-candidate', async ({ candidate }) => {
  if (!peerConnection?.remoteDescription) {
    pendingIceCandidates.push(candidate);
    return;
  }
  try { await peerConnection.addIceCandidate(candidate); } catch (_) {}
});
socket.on('call-ended', () => { showNotification(t('partnerEnded')); endCall(false); });
socket.on('disconnect', (reason) => { console.warn('[Socket.IO] disconnected:', reason); });
socket.on('connect_error', (error) => { console.warn('[Socket.IO] connection error:', error.message); });
socket.on('connect', () => {
  if (!currentCode) return;
  socket.emit('rejoin-session', currentCode, isCreator ? 'creator' : 'participant', (result) => {
    if (result?.error) return endCall(false);
    targetId = result.targetId;
    if (!targetId) return;
    peerConnection?.close();
    peerConnection = null;
    pendingIceCandidates = [];
    if (isCreator) {
      startOffer().catch(() => showNotification(t('startError')));
    } else {
      showScreen('call');
      createPeerConnection();
    }
  });
});
window.addEventListener('beforeunload', () => { if (currentCode) socket.emit('end-call'); });
const joinCode = new URLSearchParams(window.location.search).get('join');
if (/^\d{4}$/.test(joinCode || '')) { $('code-input').value = joinCode; showNotification(t('codeFilled')); }
applyLanguage();
refreshIcons();