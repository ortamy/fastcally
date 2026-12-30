const socket = io();

// STUN помогает браузерам обнаружить публичные адреса при подключении через tunnel.
// Для сетей с жёстким NAT дополнительно потребуется TURN-сервер.
const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }
  ]
};
let localStream = null, peerConnection = null, currentCode = null, isCreator = false, targetId = null, resumeToken = null;
let pendingIceCandidates = [], disconnectedTimer = null, reconnectTimer = null;
const $ = (id) => document.getElementById(id);

const translations = {
  ru: { subtitle: 'автономные видеозвонки', createCall: 'Создать звонок', or: 'или', partnerCode: 'Код собеседника', connect: 'Подключиться', privacy: 'Приватно · быстро · без аккаунта', sessionCreated: 'Сессия создана', waitingForPartner: 'Ждём собеседника<span class="loading-dots">...</span>', shareCode: 'Отправьте этот код человеку,<br>с которым хотите поговорить', downloadQr: 'Скачать QR', cancelCall: 'Отменить звонок', live: 'В эфире', secure: 'Защищено', waitingVideo: 'Ожидание видео...', microphone: 'Микрофон', camera: 'Камера', end: 'Завершить', codeAria: 'Код приглашения', callAria: 'Видеозвонок', invalidCode: 'Введите код приглашения (32 символа)', mediaError: 'Не удалось получить доступ к камере и микрофону', startError: 'Не удалось начать звонок', connectionError: 'Ошибка соединения', partnerEnded: 'Собеседник завершил звонок', codeFilled: 'Код подставлен. Нажмите Подключиться', sessionNotFound: 'Сессия не найдена', sessionOccupied: 'Сессия уже занята', tooMany: 'Слишком много попыток. Подождите минуту.', telegramBadge: 'Telegram Mini App', telegramPermissionHint: 'Разрешите доступ к камере и микрофону. Если Telegram не поддерживает видео, откройте браузер.', openBrowser: 'Открыть в браузере', copyInvite: 'Скопировать код', inviteHint: 'Код действует 10 минут. Отправьте его только собеседнику.', copied: 'Код скопирован. Отправьте его только собеседнику.', copyFailed: 'Выделите и скопируйте код вручную.', endConfirm: 'Завершить текущий звонок?', mediaUnsupported: 'Камера и микрофон недоступны в этом приложении. Откройте FastCally в браузере.' },
  en: { subtitle: 'private video calls', createCall: 'Create a call', or: 'or', partnerCode: 'Partner code', connect: 'Connect', privacy: 'Private · fast · no account', sessionCreated: 'Session created', waitingForPartner: 'Waiting for your partner<span class="loading-dots">...</span>', shareCode: 'Send this code to the person<br>you want to talk to', downloadQr: 'Download QR', cancelCall: 'Cancel call', live: 'Live', secure: 'Secure', waitingVideo: 'Waiting for video...', microphone: 'Microphone', camera: 'Camera', end: 'End call', codeAria: 'Invitation code', callAria: 'Video call', invalidCode: 'Enter the 32-character invitation code', mediaError: 'Could not access the camera and microphone', startError: 'Could not start the call', connectionError: 'Connection error', partnerEnded: 'Your partner ended the call', codeFilled: 'Code filled in. Press Connect', sessionNotFound: 'Session not found', sessionOccupied: 'Session is already occupied', tooMany: 'Too many attempts. Wait a minute.', telegramBadge: 'Telegram Mini App', telegramPermissionHint: 'Allow camera and microphone access. If Telegram does not support video, open your browser.', openBrowser: 'Open in browser', copyInvite: 'Copy invitation code', inviteHint: 'Code expires in 10 minutes. Share it only with your partner.', copied: 'Code copied. Share it only with your partner.', copyFailed: 'Select and copy the code manually.', endConfirm: 'End your current call?', mediaUnsupported: 'Camera and microphone are not available in this app. Open FastCally in your browser.' }
};
let language = 'ru';
try {
  const saved = localStorage.getItem('fastcally-language');
  if (saved === 'ru' || saved === 'en') language = saved;
} catch (_) {}
const miniApp = window.FastCallyMiniApp.initialize({
  webApp: /^\/miniapp\/?$/.test(window.location.pathname) ? window.Telegram?.WebApp : null,
  document, onBack: () => endCall(), confirmText: () => t('endConfirm'),
  fallbackConfirm: message => window.confirm(message)
});
function t(key) { return translations[language][key]; }
function translateServerError(error) { return { 'Сессия не найдена': t('sessionNotFound'), 'Сессия уже занята': t('sessionOccupied'), 'Слишком много попыток': t('tooMany') }[error] || error; }
function applyLanguage() {
  $('code-input').placeholder = t('codeAria');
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
document.querySelectorAll('[data-language]').forEach((button) => button.onclick = () => { language = button.dataset.language; try { localStorage.setItem('fastcally-language', language); } catch (_) {} applyLanguage(); });

function refreshIcons() { if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': 1.5 } }); }
function showScreen(screen) { document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('active', el.id === `${screen}-screen`)); document.querySelector('.app-shell')?.classList.toggle('call-mode', screen === 'call'); miniApp.setScreen(screen); refreshIcons(); }
let notificationTimer;
function showNotification(msg) { const el = $('notification'); el.textContent = msg; el.classList.add('show'); clearTimeout(notificationTimer); notificationTimer = setTimeout(() => el.classList.remove('show'), 3000); }
async function getMedia() {
  if (localStream) return localStream;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    const error = new Error('WebRTC media unavailable');
    error.mediaMessage = t('mediaUnsupported');
    throw error;
  }
  try { localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); $('local-video').srcObject = localStream; return localStream; }
  catch (_) { const error = new Error('Media access failed'); error.mediaMessage = t('mediaError'); throw error; }
}
function getJoinUrl(code) {
  const url = new URL(window.location.href);
  url.pathname = '/';
  url.search = '';
  url.hash = 'join=' + code;
  return url.toString();
}
function openBrowser() {
  if (currentCode || starting) return;
  const code = normalizeCode($('code-input').value);
  const url = validCode(code) ? getJoinUrl(code) : new URL('/', window.location.origin).toString();
  if (!miniApp.openBrowser(url)) window.location.assign(url);
}
async function copyInvite() {
  if (!currentCode) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(currentCode);
    miniApp.impact();
    showNotification(t('copied'));
  } catch (_) {
    const range = document.createRange();
    range.selectNodeContents($('session-code'));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    showNotification(t('copyFailed'));
  }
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
  link.download = 'fastcally-invite.png';
  link.href = canvas ? canvas.toDataURL('image/png') : image?.src || '';
  if (link.href) link.click();
}
function createPeerConnection() {
  if (peerConnection) return peerConnection;
  peerConnection = new RTCPeerConnection(rtcConfig);
  localStream?.getTracks().forEach((track) => peerConnection.addTrack(track, localStream));
  peerConnection.onicecandidate = ({ candidate }) => { if (candidate && targetId) socket.emit('ice-candidate', { target: targetId, candidate }); };
  peerConnection.ontrack = ({ streams }) => { $('remote-video').srcObject = streams[0]; $('video-placeholder').style.display = 'none'; };
  const activePeer = peerConnection;
  peerConnection.oniceconnectionstatechange = () => {
    if (peerConnection !== activePeer) return;
    console.info('[WebRTC] ICE state:', peerConnection.iceConnectionState);
  };
  peerConnection.onconnectionstatechange = () => {
    if (peerConnection !== activePeer) return;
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
function endCall(notifyServer = true) { if (notifyServer && currentCode) socket.emit('end-call'); clearTimeout(disconnectedTimer); clearTimeout(reconnectTimer); disconnectedTimer = null; reconnectTimer = null; pendingIceCandidates = []; peerConnection?.close(); peerConnection = null; localStream?.getTracks().forEach((track) => track.stop()); localStream = null; $('local-video').srcObject = null; $('remote-video').srcObject = null; $('video-placeholder').style.display = ''; clearQrCode(); currentCode = null; targetId = null; resumeToken = null; isCreator = false; $('mic-button').style.opacity = '1'; $('camera-button').style.opacity = '1'; $('mic-button').setAttribute('aria-pressed', 'false'); $('camera-button').setAttribute('aria-pressed', 'false'); showScreen('setup'); }

const normalizeCode = value => value.trim().toLowerCase().replace(/[- ]/g, '');
const validCode = code => /^[0-9a-f]{32}$/.test(code);
function request(event, ...args) {
  return new Promise((resolve, reject) => {
    socket.timeout(8000).emit(event, ...args, (error, result) => error ? reject(error) : resolve(result));
  });
}
let starting = false;
async function beginCall(create) {
  if (starting || currentCode) return;
  const code = normalizeCode($('code-input').value);
  if (!create && !validCode(code)) return showNotification(t('invalidCode'));
  starting = true;
  try {
    await getMedia();
    const result = create ? await request('create-session') : await request('join-session', code);
    if (!result || result.error) {
      endCall(false);
      return showNotification(translateServerError(result?.error || t('startError')));
    }
    currentCode = create ? result.code : code;
    resumeToken = result.resumeToken;
    isCreator = create;
    if (create) {
      $('session-code').textContent = currentCode.match(/.{8}/g).join(' ');
      generateQrCode(currentCode);
      showScreen('waiting');
    } else {
      targetId = result.targetId;
      showScreen('call');
      createPeerConnection();
    }
  } catch (error) {
    endCall(false);
    showNotification(error.mediaMessage || t('startError'));
  } finally { starting = false; }
}
$('create-button').onclick = () => beginCall(true);
$('join-button').onclick = () => beginCall(false);
$('download-qr-button').onclick = downloadQrCode;
$('copy-invite-button').onclick = copyInvite;
$('open-browser-button').onclick = openBrowser;
$('cancel-button').onclick = () => endCall(); $('hangup-button').onclick = () => endCall();
$('mic-button').onclick = () => { const track = localStream?.getAudioTracks()[0]; if (track) { track.enabled = !track.enabled; $('mic-button').style.opacity = track.enabled ? '1' : '.45'; $('mic-button').setAttribute('aria-pressed', String(!track.enabled)); miniApp.impact(); } };
$('camera-button').onclick = () => { const track = localStream?.getVideoTracks()[0]; if (track) { track.enabled = !track.enabled; $('camera-button').style.opacity = track.enabled ? '1' : '.45'; $('camera-button').setAttribute('aria-pressed', String(!track.enabled)); miniApp.impact(); } };

socket.on('user-joined', async ({ participantId }) => { if (!currentCode || !isCreator) return; targetId = participantId; clearQrCode(); $('session-code').textContent = ''; try { await startOffer(); } catch (_) { showNotification(t('startError')); } });
socket.on('offer', async ({ offer, sender }) => { if (!currentCode || sender !== targetId) return; const pc = createPeerConnection(); try { await pc.setRemoteDescription(offer); await flushIceCandidates(); const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); socket.emit('answer', { target: targetId, answer }); showScreen('call'); } catch (_) { showNotification(t('connectionError')); } });
socket.on('answer', async ({ answer, sender }) => { if (sender !== targetId) return; try { if (peerConnection) { await peerConnection.setRemoteDescription(answer); await flushIceCandidates(); } } catch (_) { showNotification(t('connectionError')); } });
socket.on('ice-candidate', async ({ candidate, sender }) => {
  if (!currentCode || sender !== targetId) return;
  if (!peerConnection?.remoteDescription) {
    pendingIceCandidates.push(candidate);
    return;
  }
  try { await peerConnection.addIceCandidate(candidate); } catch (_) {}
});
socket.on('call-ended', () => { showNotification(t('partnerEnded')); endCall(false); });
socket.on('disconnect', (reason) => { console.warn('[Socket.IO] disconnected:', reason); });
socket.on('connect_error', (error) => { console.warn('[Socket.IO] connection error:', error.message); });
function reconnectPeer(participantId) {
  targetId = participantId;
  peerConnection?.close();
  peerConnection = null;
  pendingIceCandidates = [];
  if (!targetId) return;
  if (isCreator) {
    startOffer().catch(() => showNotification(t('startError')));
  } else {
    showScreen('call');
    createPeerConnection();
  }
}
socket.on('peer-rejoined', ({ participantId }) => {
  if (currentCode && resumeToken) reconnectPeer(participantId);
});
socket.on('connect', async () => {
  if (!currentCode || !resumeToken) return;
  try {
    const result = await request('rejoin-session', currentCode, resumeToken);
    if (!result || result.error) return endCall(false);
    reconnectPeer(result.targetId);
  } catch (_) { endCall(false); }
});
window.addEventListener('beforeunload', () => { if (currentCode) socket.emit('end-call'); });
const joinCode = new URLSearchParams(window.location.hash.slice(1)).get('join');
if (joinCode && validCode(normalizeCode(joinCode))) {
  $('code-input').value = normalizeCode(joinCode);
  history.replaceState(null, '', window.location.pathname + window.location.search);
  showNotification(t('codeFilled'));
}
applyLanguage();
refreshIcons();
