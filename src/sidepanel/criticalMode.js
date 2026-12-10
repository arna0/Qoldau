// Qoldau Critical Mode (Safety & Support Mode) Controller
// Non-medical accessibility safety check-in flow:
//   Phase 1: 6-second calm soft check-in (gentle dim, calm TTS, "I'm Okay (Cancel)" button, voice/gaze cancel)
//   Phase 2: SOS Support Card, gentle Web Audio chime (mutable), optional Webhook / Telegram notification, local event log

export const CHECKIN_DURATION_MS = 6000;

const CHECKIN_TTS = {
  'en-US': "Are you okay? Say Cancel or look at the screen if you don't need help.",
  'ru-RU': 'С тобой всё в порядке? Скажи Отмена или посмотри на экран, если помощь не нужна.',
  'kk-KZ': 'Бәрі жақсы ма? Көмек керек болмаса, Тоқта деңіз немесе экранға қараңыз.',
};

const CANCEL_TTS = {
  'en-US': 'Okay, resuming normal mode.',
  'ru-RU': 'Хорошо, продолжаем работу.',
  'kk-KZ': 'Жақсы, қалыпты режимге оралдық.',
};

/**
 * SOS alerts carry the trusted contact's name and event details, so they must
 * travel over HTTPS. Plain http is accepted only for local development hooks.
 */
export function isAllowedWebhookUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol === 'https:') return true;
    const localHosts = ['localhost', '127.0.0.1', '[::1]'];
    return parsed.protocol === 'http:' && localHosts.includes(parsed.hostname);
  } catch {
    return false;
  }
}

export class CriticalModeController {
  constructor({
    sendToTab,
    speakCalm,
    getLanguage = () => 'en-US',
    onStateChange = () => {},
    onLog = () => {},
    onEventSaved = () => {},
  }) {
    this.sendToTab = sendToTab;
    this.speakCalm = speakCalm;
    this.getLanguage = getLanguage;
    this.onStateChange = onStateChange;
    this.onLog = onLog;
    this.onEventSaved = onEventSaved;

    this.phase = 'normal'; // 'normal' | 'checkin' | 'sos'
    this.triggerReason = '';
    this.triggerType = null;
    this.triggerElapsedMs = 0;

    this.checkinDurationMs = CHECKIN_DURATION_MS;
    this.checkinStartTs = 0;
    this.checkinIntervalId = null;
    this.checkinTimeoutId = null;

    this.muted = false;
    this.audioCtx = null;
    this.chimeIntervalId = null;

    this.settings = {
      contactName: 'Trusted Caregiver (Demo)',
      contactPhone: '103 / 112',
      emergencyNote: 'Child with motor accessibility needs — please check in immediately.',
      webhookUrl: '',
      telegramBotToken: '',
      telegramChatId: '',
    };

    this.eventHistory = [];
  }

  setSettings(next) {
    this.settings = { ...this.settings, ...next };
  }

  getSettings() {
    return { ...this.settings };
  }

  isActive() {
    return this.phase !== 'normal';
  }

  async syncPageOverlay(payload) {
    try {
      await this.sendToTab(payload);
    } catch {
      // Active tab might be restricted (chrome://) — Side Panel still operates safely
    }
  }

  // =========================================================================
  // Phase 1: 6-Second Soft Check-In
  // =========================================================================

  async enterCheckin({
    reason = 'Manual simulation / safety check',
    triggerType = 'SIMULATED',
    elapsedMs = 4000,
    durationMs = CHECKIN_DURATION_MS,
  } = {}) {
    if (this.phase !== 'normal') return false;

    this.phase = 'checkin';
    this.triggerReason = reason;
    this.triggerType = triggerType;
    this.triggerElapsedMs = elapsedMs;
    this.checkinDurationMs = durationMs;
    this.checkinStartTs = Date.now();
    this.muted = false;

    this.onLog('SOS', `Phase 1 Check-In started (${triggerType}): ${reason}`);
    this.onStateChange({
      phase: 'checkin',
      remainingMs: durationMs,
      totalMs: durationMs,
      reason,
      triggerType,
      contactName: this.settings.contactName,
      muted: this.muted,
    });

    const lang = this.getLanguage();
    const prompt = CHECKIN_TTS[lang] || CHECKIN_TTS['en-US'];

    await this.syncPageOverlay({
      type: 'ENTER_CRITICAL_OVERLAY',
      phase: 'checkin',
      remainingSec: Math.ceil(durationMs / 1000),
      message: prompt,
    });

    // The user may already have cancelled (voice / gaze) while the overlay was being shown.
    if (this.phase !== 'checkin') return false;
    this.clearCheckinTimers();
    // Speak calmly without blocking the countdown timer
    Promise.resolve(this.speakCalm(prompt)).catch(() => {});

    this.checkinIntervalId = window.setInterval(() => {
      if (this.phase !== 'checkin') return;
      const elapsed = Date.now() - this.checkinStartTs;
      const remainingMs = Math.max(0, this.checkinDurationMs - elapsed);

      this.onStateChange({
        phase: 'checkin',
        remainingMs,
        totalMs: this.checkinDurationMs,
        reason: this.triggerReason,
        triggerType: this.triggerType,
        contactName: this.settings.contactName,
        muted: this.muted,
      });

      this.syncPageOverlay({
        type: 'UPDATE_CRITICAL_OVERLAY',
        phase: 'checkin',
        remainingSec: Math.ceil(remainingMs / 1000),
      });
    }, 200);

    this.checkinTimeoutId = window.setTimeout(() => {
      if (this.phase === 'checkin') {
        this.activateSOS();
      }
    }, durationMs);

    return true;
  }

  clearCheckinTimers() {
    if (this.checkinIntervalId !== null) {
      window.clearInterval(this.checkinIntervalId);
      this.checkinIntervalId = null;
    }
    if (this.checkinTimeoutId !== null) {
      window.clearTimeout(this.checkinTimeoutId);
      this.checkinTimeoutId = null;
    }
  }

  // =========================================================================
  // Phase 2: SOS Activation (if 6-second check-in is not canceled)
  // =========================================================================

  async activateSOS() {
    this.clearCheckinTimers();
    this.phase = 'sos';

    const totalUnresponsiveSec = Math.max(1, Math.round((this.triggerElapsedMs + this.checkinDurationMs) / 1000));
    const timestamp = new Date().toISOString();
    const summary = `User unresponsive in frame for ${totalUnresponsiveSec}s (${this.triggerReason})`;

    const eventRecord = {
      id: `evt-${Date.now()}`,
      timestamp,
      triggerType: this.triggerType,
      summary,
      trustedContact: this.settings.contactName || 'Trusted Caregiver (Demo)',
      webhookStatus: 'not_configured',
      telegramStatus: 'not_configured',
    };

    this.onLog('SOS', `Phase 2 SOS ACTIVATED: ${summary}`);
    this.startGentleChime();

    await this.syncPageOverlay({
      type: 'ENTER_CRITICAL_OVERLAY',
      phase: 'sos',
      contactName: eventRecord.trustedContact,
      contactPhone: this.settings.contactPhone || '103 / 112',
      emergencyNote: this.settings.emergencyNote || 'Please check in immediately.',
      message: `Support requested — notifying ${eventRecord.trustedContact}`,
      playLocalAudio: false,
    });
    try {
      chrome.runtime?.sendMessage?.({ type: 'OFFSCREEN_PLAY_SOS_ALARM' })?.catch?.(() => {});
    } catch {
      // Optional offscreen alarm
    }

    this.onStateChange({
      phase: 'sos',
      event: eventRecord,
      contactName: eventRecord.trustedContact,
      muted: this.muted,
    });

    // Optional external notifications (Webhook URL and/or Telegram Bot API)
    const [webhookStatus, telegramStatus] = await Promise.all([
      this.sendWebhookNotification(eventRecord),
      this.sendTelegramNotification(eventRecord),
    ]);

    eventRecord.webhookStatus = webhookStatus;
    eventRecord.telegramStatus = telegramStatus;

    this.eventHistory.unshift(eventRecord);
    if (this.eventHistory.length > 25) {
      this.eventHistory.length = 25;
    }

    await this.persistEventLog(eventRecord);
    this.onEventSaved(eventRecord);

    if (this.phase === 'sos') {
      this.onStateChange({
        phase: 'sos',
        event: eventRecord,
        contactName: eventRecord.trustedContact,
        muted: this.muted,
      });
    }

    return eventRecord;
  }

  isSafeHttpUrl(rawUrl) {
    return isAllowedWebhookUrl(rawUrl);
  }

  async sendWebhookNotification(eventRecord) {
    const url = String(this.settings.webhookUrl || '').trim();
    if (!url) return 'not_configured';
    if (!this.isSafeHttpUrl(url)) {
      this.onLog(
        'ERR',
        'Webhook URL rejected: use an https:// address (plain http is allowed only for localhost testing).'
      );
      return 'invalid_url';
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: 'Qoldau',
          category: 'accessibility_safety_checkin',
          nonMedicalNotice: 'Automated presence/stability check-in only; not a medical diagnosis.',
          ...eventRecord,
        }),
      });
      const status = res.ok ? `sent (${res.status})` : `http_${res.status}`;
      this.onLog('SOS', `Webhook notification: ${status}`);
      return status;
    } catch (err) {
      const msg = `failed (${err instanceof Error ? err.message : String(err)})`;
      this.onLog('ERR', `Webhook delivery error: ${msg}`);
      return msg;
    }
  }

  async sendTestAlert() {
    const testEvent = {
      id: `test-${Date.now()}`,
      timestamp: new Date().toISOString(),
      triggerType: 'TEST_PING',
      summary: 'Qoldau Test Alert — Webhook / Telegram connection check',
      trustedContact: this.settings.contactName || 'Trusted Caregiver (Demo)',
    };
    const [webhookStatus, telegramStatus] = await Promise.all([
      this.sendWebhookNotification(testEvent),
      this.sendTelegramNotification(testEvent),
    ]);
    return { webhookStatus, telegramStatus };
  }

  async sendTelegramNotification(eventRecord) {
    const token = String(this.settings.telegramBotToken || '').trim();
    const chatId = String(this.settings.telegramChatId || '').trim();
    if (!token || !chatId) return 'not_configured';

    try {
      const text = [
        `Qoldau Safety Check-In Alert`,
        `Contact: ${eventRecord.trustedContact}`,
        `Details: ${eventRecord.summary}`,
        `Time: ${eventRecord.timestamp}`,
        `(Accessibility check-in — not a medical diagnosis)`,
      ].join('\n');

      const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
      const status = res.ok ? `sent (${res.status})` : `http_${res.status}`;
      this.onLog('SOS', `Telegram notification: ${status}`);
      return status;
    } catch (err) {
      const msg = `failed (${err instanceof Error ? err.message : String(err)})`;
      this.onLog('ERR', `Telegram delivery error: ${msg}`);
      return msg;
    }
  }

  async persistEventLog(eventRecord) {
    try {
      const stored = await chrome.storage.local.get('qoldauSafetyLog');
      const existing = Array.isArray(stored?.qoldauSafetyLog) ? stored.qoldauSafetyLog : [];
      const updated = [eventRecord, ...existing].slice(0, 30);
      await chrome.storage.local.set({ qoldauSafetyLog: updated });
    } catch {
      // Ignore optional storage errors
    }
  }

  // =========================================================================
  // Cancel / Resolve Critical Mode
  // =========================================================================

  async cancel(cancelSource = 'button', { announce = true } = {}) {
    if (this.phase === 'normal') return false;
    const prevPhase = this.phase;

    this.clearCheckinTimers();
    this.stopGentleChime();
    this.phase = 'normal';

    await this.syncPageOverlay({ type: 'EXIT_CRITICAL_OVERLAY' });
    try {
      chrome.runtime?.sendMessage?.({ type: 'OFFSCREEN_STOP_SOS_ALARM' })?.catch?.(() => {});
    } catch {
      // Optional offscreen alarm
    }

    this.onLog('SOS', `Critical Mode (${prevPhase}) canceled via ${cancelSource}.`);
    this.onStateChange({
      phase: 'normal',
      canceledBy: cancelSource,
      muted: false,
    });

    if (announce && prevPhase === 'checkin') {
      const lang = this.getLanguage();
      Promise.resolve(this.speakCalm(CANCEL_TTS[lang] || CANCEL_TTS['en-US'])).catch(() => {});
    }

    return true;
  }

  // =========================================================================
  // Gentle Sensory-Safe Attention Chime (Web Audio API — Zero External Audio)
  // =========================================================================

  playSingleChimeTone() {
    if (this.muted || this.phase !== 'sos') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!this.audioCtx) {
        this.audioCtx = new AudioCtx();
      }
      if (this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }

      const now = this.audioCtx.currentTime;
      const notes = [523.25, 659.25, 783.99]; // Soft warm C5 -> E5 -> G5 bell arpeggio

      notes.forEach((freq, idx) => {
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.18);

        gain.gain.setValueAtTime(0.0001, now + idx * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.18 + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.18 + 0.75);

        osc.connect(gain);
        gain.connect(this.audioCtx.destination);
        osc.start(now + idx * 0.18);
        osc.stop(now + idx * 0.18 + 0.8);
      });
    } catch {
      // Audio playback optional if blocked by autoplay policy
    }
  }

  startGentleChime() {
    this.stopGentleChime();
    if (this.muted) return;
    this.playSingleChimeTone();
    this.chimeIntervalId = window.setInterval(() => {
      if (!this.muted && this.phase === 'sos') {
        this.playSingleChimeTone();
      }
    }, 2800);
  }

  stopGentleChime() {
    if (this.chimeIntervalId !== null) {
      window.clearInterval(this.chimeIntervalId);
      this.chimeIntervalId = null;
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.muted) {
      this.stopGentleChime();
      this.onLog('SOS', 'Attention chime muted.');
    } else if (this.phase === 'sos') {
      this.startGentleChime();
      this.onLog('SOS', 'Attention chime unmuted.');
    }
    this.onStateChange({
      phase: this.phase,
      muted: this.muted,
      contactName: this.settings.contactName,
      event: this.eventHistory[0] || null,
    });
    return this.muted;
  }
}
