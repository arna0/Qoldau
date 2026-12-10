// Qoldau Dedicated Permission Onboarding Page (permissions.html)
// Chrome Side Panels cannot reliably display or persist first-time getUserMedia popups.
// Granting permissions once in this normal extension tab permanently unlocks Camera & Mic
// for the entire chrome-extension://<id> origin (including the Side Panel).

const camBadge = document.getElementById('cam-badge');
const micBadge = document.getElementById('mic-badge');
const setupVideo = document.getElementById('setup-video');
const camPlaceholder = document.getElementById('cam-placeholder');
const micMeterFill = document.getElementById('mic-meter-fill');
const micDb = document.getElementById('mic-db');
const micHint = document.getElementById('mic-hint');
const grantBothBtn = document.getElementById('grant-both-btn');
const grantCamBtn = document.getElementById('grant-cam-btn');
const grantMicBtn = document.getElementById('grant-mic-btn');
const closeTabBtn = document.getElementById('close-tab-btn');
const diagnosticBox = document.getElementById('diagnostic-box');

let activeStream = null;
let audioCtx = null;
let meterRafId = null;

function setBadge(el, state) {
  el.dataset.state = state;
  if (state === 'granted') el.textContent = 'Allowed';
  else if (state === 'denied') el.textContent = 'Blocked';
  else el.textContent = 'Needs Access';
}

async function queryPermissionState(name) {
  try {
    if (!navigator.permissions?.query) return 'prompt';
    const res = await navigator.permissions.query({ name });
    return res.state;
  } catch {
    return 'prompt';
  }
}

async function refreshPermissionBadges() {
  const [camState, micState] = await Promise.all([
    queryPermissionState('camera'),
    queryPermissionState('microphone'),
  ]);
  setBadge(camBadge, camState);
  setBadge(micBadge, micState);

  if (camState === 'granted' && micState === 'granted') {
    closeTabBtn.hidden = false;
  }
  return { camState, micState };
}

function stopActivePreview() {
  if (meterRafId !== null) {
    cancelAnimationFrame(meterRafId);
    meterRafId = null;
  }
  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
  setupVideo.srcObject = null;
}

function startMicMeter(stream) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  try {
    audioCtx = new AudioCtx();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) sum += data[i];
      const avg = sum / data.length;
      const pct = Math.min(100, Math.round((avg / 90) * 100));
      micMeterFill.style.width = `${pct}%`;
      micDb.textContent = `Level: ${pct}%`;
      meterRafId = requestAnimationFrame(tick);
    };
    tick();
  } catch {
    // Ignore optional meter errors
  }
}

async function notifySidePanelGranted(details) {
  try {
    await chrome.storage.local.set({ qoldauPermissionsGranted: true });
  } catch {
    // Ignore
  }
  try {
    await chrome.runtime.sendMessage({ type: 'PERMISSIONS_GRANTED', ...details });
  } catch {
    // Side panel may be closed
  }
}

function formatHardwareError(err) {
  const name = err?.name || 'Error';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return (
      '<strong>Permission blocked:</strong> Click the tune/lock icon in Chrome\'s address bar above → set Camera &amp; Microphone to <strong>Allow</strong>, then click Retry. ' +
      'On Windows, also verify <em>Settings → Privacy &amp; security → Camera / Microphone</em> allows Chrome.'
    );
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '<strong>No device detected:</strong> Please connect a webcam or microphone (or choose "Camera Only" / "Mic Only").';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '<strong>Device busy:</strong> Another app (Zoom, Meet, OBS, Discord) is currently locking your camera/microphone. Close it and retry.';
  }
  return `<strong>Setup error (${escapeHtml(name)}):</strong> ${escapeHtml(err?.message || String(err))}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

async function requestDevices({ video, audio }) {
  stopActivePreview();
  diagnosticBox.textContent = 'Waiting for browser permission confirmation...';

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: video ? { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } : false,
      audio: audio ? { echoCancellation: true, noiseSuppression: true } : false,
    });
    activeStream = stream;

    if (video && stream.getVideoTracks().length > 0) {
      setupVideo.srcObject = stream;
      await setupVideo.play();
      camPlaceholder.hidden = true;
      setBadge(camBadge, 'granted');
    }

    if (audio && stream.getAudioTracks().length > 0) {
      micHint.textContent = 'Microphone active — speak now to see live bar!';
      setBadge(micBadge, 'granted');
      startMicMeter(stream);
    }

    closeTabBtn.hidden = false;
    diagnosticBox.innerHTML =
      '<strong>Success!</strong> Hardware access is now permanently allowed for Qoldau. Click <strong>All Set — Return to Side Panel</strong> to release the preview and start using Voice &amp; Head-Tracking.';

    await notifySidePanelGranted({ video, audio });
  } catch (err) {
    diagnosticBox.innerHTML = formatHardwareError(err);
    await refreshPermissionBadges();
  }
}

grantBothBtn.addEventListener('click', () => requestDevices({ video: true, audio: true }));
grantCamBtn.addEventListener('click', () => requestDevices({ video: true, audio: false }));
grantMicBtn.addEventListener('click', () => requestDevices({ video: false, audio: true }));
closeTabBtn.addEventListener('click', () => {
  stopActivePreview();
  window.close();
});

window.addEventListener('beforeunload', stopActivePreview);
refreshPermissionBadges();
