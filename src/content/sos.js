// Qoldau Fail-Safe Offline Distress / SOS Overlay & Local Web Audio Alarm (Shadow DOM Isolated)
// Works 100% offline with zero external API dependencies.
// Displays a full-screen high-contrast non-flashing SOS banner with emergency instructions/contacts
// and interactive Cancel / Mute controls right on the webpage.

import { t } from '../shared/i18n.js';

export class ContentSosBanner {
  constructor(rootLayer, { onCancel = () => {}, onToggleMute = () => {}, onEscalate = () => {} } = {}) {
    this.rootLayer = rootLayer;
    this.onCancel = onCancel;
    this.onToggleMute = onToggleMute;
    this.onEscalate = onEscalate;

    this.phase = 'normal'; // 'normal' | 'checkin' | 'sos'
    this.lang = 'en-US';
    this.muted = false;
    this.localAudioCtx = null;
    this.localAlarmInterval = null;
    this.checkinTimer = null;
    this.checkinRemainingSec = 6;

    this.buildDom();
  }

  buildDom() {
    this.veilEl = document.createElement('div');
    this.veilEl.className = 'qoldau-critical-veil';
    this.veilEl.setAttribute('role', 'alertdialog');
    this.veilEl.setAttribute('aria-modal', 'true');

    this.cardEl = document.createElement('div');
    this.cardEl.className = 'qoldau-critical-banner';

    this.badgeEl = document.createElement('div');
    this.badgeEl.className = 'qoldau-critical-badge';
    this.badgeEl.textContent = 'QOLDAU SAFETY CHECK-IN';

    this.titleEl = document.createElement('div');
    this.titleEl.className = 'qoldau-critical-title';

    this.subEl = document.createElement('div');
    this.subEl.className = 'qoldau-critical-sub';

    this.infoBoxEl = document.createElement('div');
    this.infoBoxEl.className = 'qoldau-sos-info';

    this.actionsEl = document.createElement('div');
    this.actionsEl.className = 'qoldau-sos-actions';

    this.cancelBtn = document.createElement('button');
    this.cancelBtn.type = 'button';
    this.cancelBtn.className = 'qoldau-sos-btn qoldau-sos-btn-safe';
    this.cancelBtn.textContent = "I'm Okay (Cancel)";
    this.cancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      // Only a real user gesture may cancel an alert; webpage scripts can reach this open shadow root.
      if (!e.isTrusted) return;
      this.hide();
      this.onCancel('banner_button');
    });

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'qoldau-sos-btn qoldau-sos-btn-mute';
    this.muteBtn.textContent = 'Mute Alarm';
    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!e.isTrusted) return;
      this.toggleLocalMute();
      this.onToggleMute();
    });

    this.actionsEl.append(this.cancelBtn, this.muteBtn);
    this.cardEl.append(this.badgeEl, this.titleEl, this.subEl, this.infoBoxEl, this.actionsEl);
    this.veilEl.appendChild(this.cardEl);
    this.rootLayer.appendChild(this.veilEl);
  }

  playLocalAlarmPulse() {
    if (this.muted || this.phase !== 'sos') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      if (!this.localAudioCtx) this.localAudioCtx = new AudioCtx();
      if (this.localAudioCtx.state === 'suspended') this.localAudioCtx.resume().catch(() => {});

      const now = this.localAudioCtx.currentTime;
      const pattern = [
        { freq: 660, start: 0.0, dur: 0.22 },
        { freq: 880, start: 0.25, dur: 0.26 },
        { freq: 660, start: 0.55, dur: 0.22 },
      ];
      for (const n of pattern) {
        const osc = this.localAudioCtx.createOscillator();
        const gain = this.localAudioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(n.freq, now + n.start);
        gain.gain.setValueAtTime(0.0001, now + n.start);
        gain.gain.exponentialRampToValueAtTime(0.2, now + n.start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
        osc.connect(gain);
        gain.connect(this.localAudioCtx.destination);
        osc.start(now + n.start);
        osc.stop(now + n.start + n.dur + 0.02);
      }
    } catch {
      // Autoplay restriction fallback
    }
  }

  startLocalAlarm() {
    this.stopLocalAlarm();
    if (this.muted) return;
    this.playLocalAlarmPulse();
    this.localAlarmInterval = window.setInterval(() => {
      if (!this.muted && this.phase === 'sos') {
        this.playLocalAlarmPulse();
      }
    }, 1600);
  }

  stopLocalAlarm() {
    if (this.localAlarmInterval !== null) {
      window.clearInterval(this.localAlarmInterval);
      this.localAlarmInterval = null;
    }
    if (this.localAudioCtx) {
      this.localAudioCtx.close().catch(() => {});
      this.localAudioCtx = null;
    }
  }

  toggleLocalMute() {
    this.muted = !this.muted;
    this.muteBtn.textContent = this.muted ? t(this.lang, 'sosUnmuteBtn') : t(this.lang, 'sosMuteBtn');
    if (this.muted) {
      this.stopLocalAlarm();
    } else if (this.phase === 'sos') {
      this.startLocalAlarm();
    }
  }

  clearCheckinTimer() {
    if (this.checkinTimer !== null) {
      window.clearInterval(this.checkinTimer);
      this.checkinTimer = null;
    }
  }

  show({
    phase = 'checkin',
    lang = 'en-US',
    remainingSec = 6,
    contactName = 'Trusted Caregiver',
    contactPhone = '103 / 112',
    emergencyNote = 'Child with motor accessibility needs — please check in immediately.',
    message = '',
    playLocalAudio = false,
    autoEscalate = false,
  } = {}) {
    this.lang = lang || this.lang || 'en-US';
    this.phase = phase === 'sos' ? 'sos' : 'checkin';
    this.veilEl.classList.add('is-visible');
    this.veilEl.classList.toggle('is-sos', this.phase === 'sos');

    if (this.phase === 'sos') {
      this.clearCheckinTimer();
      this.badgeEl.textContent = t(this.lang, 'sosBannerBadge');
      this.titleEl.textContent = `${t(this.lang, 'sosHelpNeeded')} — ${contactName}`;
      this.subEl.textContent =
        message || 'Hands-free Distress Alert is active. Please assist immediately or call emergency services.';
      this.infoBoxEl.hidden = false;
      this.infoBoxEl.textContent = `${contactPhone} · ${contactName} · ${emergencyNote}`;
      this.muteBtn.hidden = false;
      this.muteBtn.textContent = this.muted ? t(this.lang, 'sosUnmuteBtn') : t(this.lang, 'sosMuteBtn');
      this.cancelBtn.textContent = t(this.lang, 'sosResolveBtn');
      if (playLocalAudio) {
        this.startLocalAlarm();
      }
    } else {
      this.stopLocalAlarm();
      this.checkinRemainingSec = typeof remainingSec === 'number' ? remainingSec : 6;
      this.badgeEl.textContent = t(this.lang, 'sosCheckinBadge');
      this.titleEl.textContent = `${t(this.lang, 'areYouOkay')} (${this.checkinRemainingSec}s)`;
      this.subEl.textContent = message || t(this.lang, 'checkinSub');
      this.infoBoxEl.hidden = false;
      this.infoBoxEl.textContent = `SOS (${contactName} · ${contactPhone})`;
      this.muteBtn.hidden = true;
      this.cancelBtn.textContent = t(this.lang, 'imOkayCancel');

      if (autoEscalate && this.checkinTimer === null) {
        this.checkinTimer = window.setInterval(() => {
          this.checkinRemainingSec -= 1;
          if (this.checkinRemainingSec <= 0) {
            this.clearCheckinTimer();
            this.show({
              phase: 'sos',
              lang: this.lang,
              contactName,
              contactPhone,
              emergencyNote,
              playLocalAudio: true,
            });
            this.onEscalate();
          } else if (this.phase === 'checkin') {
            this.titleEl.textContent = `${t(this.lang, 'areYouOkay')} (${this.checkinRemainingSec}s)`;
          }
        }, 1000);
      }
    }
  }

  hide() {
    this.phase = 'normal';
    this.muted = false;
    this.clearCheckinTimer();
    this.stopLocalAlarm();
    this.veilEl.classList.remove('is-visible', 'is-sos');
    this.muteBtn.textContent = 'Mute Alarm';
  }
}
