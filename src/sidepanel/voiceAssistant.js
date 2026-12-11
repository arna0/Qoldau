// Qoldau "Mila" Voice Assistant Engine
// Runs inside the MV3 Side Panel using Web Speech API (SpeechRecognition + speechSynthesis).
// Features: continuous listening, EN/RU/KK switching, wake-word + 8s active window,
// chained commands, automatic restart, and strict dual-layer TTS self-echo muting.

import { extractWakeWord, isCriticalCancelPhrase, parseVoiceCommand } from './voiceParser.js';

export const SUPPORTED_LANGUAGES = {
  'en-US': {
    code: 'en-US',
    short: 'EN',
    label: 'English',
    prompts: {
      wake: 'Listening',
      sleep: 'Standing by',
      numbersShown: 'Numbers ready',
      numbersHidden: 'Numbers hidden',
      clicked: (n) => `Clicked ${n}`,
      scrolled: (dir) => `Scrolling ${dir}`,
      back: 'Going back',
      typed: 'Text entered',
      notUnderstood: 'Say that again',
    },
  },
  'ru-RU': {
    code: 'ru-RU',
    short: 'RU',
    label: 'Русский',
    prompts: {
      wake: 'Слушаю',
      sleep: 'Жду команду',
      numbersShown: 'Номера показаны',
      numbersHidden: 'Номера скрыты',
      clicked: (n) => `Нажато ${n}`,
      scrolled: (dir) => (dir === 'up' ? 'Листаю вверх' : 'Листаю вниз'),
      back: 'Назад',
      typed: 'Текст введён',
      notUnderstood: 'Повтори команду',
    },
  },
  'kk-KZ': {
    code: 'kk-KZ',
    short: 'KZ',
    label: 'Қазақша',
    prompts: {
      wake: 'Тыңдап тұрмын',
      sleep: 'Күту режимі',
      numbersShown: 'Нөмірлер көрсетілді',
      numbersHidden: 'Нөмірлер жасырылды',
      clicked: (n) => `${n} басылды`,
      scrolled: (dir) => (dir === 'up' ? 'Жоғары' : 'Төмен'),
      back: 'Артқа',
      typed: 'Мәтін енгізілді',
      notUnderstood: 'Қайталап айтыңыз',
    },
  },
};

const ACTIVE_WINDOW_MS = 8000;
const ECHO_COOLDOWN_MS = 400;
const RESTART_BACKOFF_MS = 280;
const FATAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture']);

export class JarvisVoiceAssistant {
  constructor({
    lang = 'en-US',
    onStateChange = () => {},
    onTranscript = () => {},
    onCommand = async () => ({ ok: true }),
    onLog = () => {},
    onActiveTimerTick = () => {},
    isInCriticalCheckin = () => false,
    onCriticalCancel = () => {},
    onPermissionNeeded = () => {},
    onAudioActivity = () => {},
    isNumbersVisible = () => false,
    isHeadCursorActive = () => false,
    interpretWithAI = null,
    isAiFirst = () => false,
    onThinking = () => {},
    alwaysOnWake = true,
    onAutoWake = () => {},
    onMicGranted = () => {},
  } = {}) {
    this.lang = SUPPORTED_LANGUAGES[lang] ? lang : 'en-US';
    this.onStateChange = onStateChange;
    this.onTranscript = onTranscript;
    this.onCommand = onCommand;
    this.onLog = onLog;
    this.onActiveTimerTick = onActiveTimerTick;
    this.isInCriticalCheckin = isInCriticalCheckin;
    this.onCriticalCancel = onCriticalCancel;
    this.onPermissionNeeded = onPermissionNeeded;
    this.onAudioActivity = onAudioActivity;
    this.isNumbersVisible = isNumbersVisible;
    this.isHeadCursorActive = isHeadCursorActive;
    this.interpretWithAI = interpretWithAI;
    this.isAiFirst = isAiFirst;
    this.onThinking = onThinking;
    this.alwaysOnWake = Boolean(alwaysOnWake);
    this.onAutoWake = onAutoWake;
    this.onMicGranted = onMicGranted;

    this.enabled = false;
    this.micEnabled = false;
    this.wakeGuardActive = false; // Passive always-on wake-word listener while Voice Assistant is OFF (Alisa mode)
    this.micPermissionGranted = false;
    this.wakeGuardRestartTimer = null;
    this.minConfidence = 0.45; // Confidence threshold to avoid noise false triggers while tolerating impaired speech
    this.directMode = false; // When true, commands execute immediately without requiring a wake-word
    this.voiceRepliesEnabled = true; // Can be toggled off for instant chime-only feedback without TTS mute delay
    this.mode = 'off'; // 'off' | 'standby' | 'listening' | 'speaking' | 'error'
    this.isSpeaking = false;
    this.ignoreUntilTs = 0;
    this.speechToken = 0;

    this.recognition = null;
    this.recognitionRunning = false;
    this.intentionalStop = false;

    this.activeTimeoutId = null;
    this.activeTickIntervalId = null;
    this.activeExpiresAt = 0;
    this.restartTimerId = null;
    this.ttsWatchdogId = null;
    this.ttsCooldownTimerId = null;

    this.lastProcessedKey = '';
    this.lastProcessedTs = 0;
  }

  getSpeechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  getLanguageConfig() {
    return SUPPORTED_LANGUAGES[this.lang] || SUPPORTED_LANGUAGES['en-US'];
  }

  setMode(nextMode, detail = '') {
    this.mode = nextMode;
    this.onStateChange({
      mode: this.mode,
      enabled: this.enabled,
      lang: this.lang,
      isSpeaking: this.isSpeaking,
      wakeGuardActive: this.wakeGuardActive,
      alwaysOnWake: this.alwaysOnWake,
      detail,
    });
  }

  setAlwaysOnWake(enabled) {
    this.alwaysOnWake = Boolean(enabled);
    if (!this.enabled) {
      if (this.alwaysOnWake) {
        this.startWakeGuard().catch(() => {});
      } else {
        this.stopWakeGuard();
      }
    }
    this.setMode(this.mode);
  }

  playWakeChime() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = [
        { freq: 587.33, start: 0.0, dur: 0.09 },
        { freq: 880.0, start: 0.085, dur: 0.14 },
      ];
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, now + n.start);
        gain.gain.setValueAtTime(0.0001, now + n.start);
        gain.gain.exponentialRampToValueAtTime(0.085, now + n.start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + n.start);
        osc.stop(now + n.start + n.dur + 0.02);
      }
      window.setTimeout(() => ctx.close().catch(() => {}), 380);
    } catch {
      // Optional chime
    }
  }

  async isMicPermissionGrantedSilently() {
    try {
      if (!navigator.permissions?.query) return false;
      const status = await navigator.permissions.query({ name: 'microphone' });
      const granted = status.state === 'granted';
      if (granted) this.micPermissionGranted = true;
      return granted;
    } catch {
      return false;
    }
  }

  async startWakeGuard({ skipPermissionCheck = false } = {}) {
    if (!this.alwaysOnWake || this.enabled) return false;
    if (!this.getSpeechRecognitionCtor()) return false;
    if (this.wakeGuardRestartTimer !== null) {
      window.clearTimeout(this.wakeGuardRestartTimer);
      this.wakeGuardRestartTimer = null;
    }

    if (!skipPermissionCheck && !this.micPermissionGranted) {
      const granted = await this.isMicPermissionGrantedSilently();
      if (!granted) return false;
    }

    this.micPermissionGranted = true;
    this.wakeGuardActive = true;
    this.micEnabled = true;
    if (!this.recognitionRunning && !this.isSpeaking) {
      this.startRecognitionInternal();
    }
    this.onLog('SYS', 'Always-on "Mila" wake-word guard active (say "Mila" anytime to turn Voice ON).');
    this.setMode('off');
    return true;
  }

  stopWakeGuard() {
    if (this.wakeGuardRestartTimer !== null) {
      window.clearTimeout(this.wakeGuardRestartTimer);
      this.wakeGuardRestartTimer = null;
    }
    this.wakeGuardActive = false;
    if (!this.enabled) {
      this.micEnabled = false;
      this.clearRestartTimer();
      this.stopRecognitionInternal(true);
    }
  }

  setDirectMode(enabled) {
    this.directMode = Boolean(enabled);
    if (this.enabled && !this.isSpeaking) {
      this.setMode(
        this.directMode ? 'listening' : 'standby',
        this.directMode
          ? 'Direct commands active — speak any command'
          : `Standby — say "Mila" or "Мила"`
      );
    }
  }

  setVoiceReplies(enabled) {
    this.voiceRepliesEnabled = Boolean(enabled);
  }

  playEarcon(freq = 660, durationSec = 0.09) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + durationSec);
      window.setTimeout(() => ctx.close().catch(() => {}), 250);
    } catch {
      // Optional earcon
    }
  }

  async setLanguage(nextLang) {
    if (!SUPPORTED_LANGUAGES[nextLang]) return;
    const prevLang = this.lang;
    this.lang = nextLang;

    if (prevLang !== nextLang) {
      this.onLog('SYS', `Voice language switched to ${SUPPORTED_LANGUAGES[nextLang].label} (${nextLang})`);
    }

    if ((this.enabled || this.wakeGuardActive) && this.micEnabled) {
      // Restart recognition with the updated language tag
      this.stopRecognitionInternal(true);
      if (!this.isSpeaking) {
        this.scheduleRestart(120);
      }
    }
    this.setMode(this.mode, `Language: ${SUPPORTED_LANGUAGES[nextLang].short}`);
  }

  async ensureMicrophonePermission() {
    if (!navigator.mediaDevices?.getUserMedia) return true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      return true;
    } catch (err) {
      this.onLog(
        'ERR',
        `Microphone access denied (${err?.name || 'PermissionError'}). Allow microphone for this extension in Chrome settings.`
      );
      return false;
    }
  }

  async start({ skipPermissionCheck = false } = {}) {
    if (this.enabled) return true;

    const SpeechRecognitionCtor = this.getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) {
      this.setMode('error', 'SpeechRecognition API unavailable in this browser');
      this.onLog('ERR', 'Web Speech API (SpeechRecognition) is not supported in this browser.');
      return false;
    }

    if (!skipPermissionCheck && !this.micPermissionGranted) {
      const hasMic = await this.ensureMicrophonePermission();
      if (!hasMic) {
        this.onPermissionNeeded('microphone');
        this.setMode('error', 'Microphone setup needed — click Setup Mic & Camera');
        return false;
      }
    }

    if (this.wakeGuardRestartTimer !== null) {
      window.clearTimeout(this.wakeGuardRestartTimer);
      this.wakeGuardRestartTimer = null;
    }
    this.micPermissionGranted = true;
    this.onMicGranted();
    this.wakeGuardActive = false;
    this.enabled = true;
    this.micEnabled = true;
    this.setMode(
      this.directMode ? 'listening' : 'standby',
      this.directMode
        ? `Direct mode (${this.getLanguageConfig().short}) — speak any command`
        : `Standby (${this.getLanguageConfig().short}) — say "Mila" or "Мила"`
    );
    this.onLog('SYS', `Voice enabled (${this.lang}, mode: ${this.directMode ? 'Direct' : 'Wake-Word'}).`);
    if (!this.recognitionRunning) {
      this.startRecognitionInternal();
    }
    return true;
  }

  stop({ suppressWakeGuard = false } = {}) {
    this.enabled = false;
    this.wakeGuardActive = false;
    this.micEnabled = false;
    this.clearActiveWindow();
    this.clearRestartTimer();
    this.clearTtsTimers();
    if (this.wakeGuardRestartTimer !== null) {
      window.clearTimeout(this.wakeGuardRestartTimer);
      this.wakeGuardRestartTimer = null;
    }
    this.stopRecognitionInternal(true);
    this.speechToken += 1;
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    this.isSpeaking = false;
    this.ignoreUntilTs = 0;
    this.setMode('off', 'Voice assistant paused');
    this.onLog('SYS', 'Mila Voice stopped.');

    // Yandex Alisa behavior: keep listening passively for "Mila" even after turning Voice OFF
    if (!suppressWakeGuard && this.alwaysOnWake && this.micPermissionGranted) {
      this.wakeGuardRestartTimer = window.setTimeout(() => {
        this.wakeGuardRestartTimer = null;
        if (!this.enabled && this.alwaysOnWake) {
          this.startWakeGuard({ skipPermissionCheck: true }).catch(() => {});
        }
      }, 360);
    }
  }

  // =========================================================================
  // SpeechRecognition Lifecycle (continuous + auto-restart)
  // =========================================================================

  clearRestartTimer() {
    if (this.restartTimerId !== null) {
      window.clearTimeout(this.restartTimerId);
      this.restartTimerId = null;
    }
  }

  scheduleRestart(delayMs = RESTART_BACKOFF_MS) {
    this.clearRestartTimer();
    if ((!this.enabled && !this.wakeGuardActive) || this.isSpeaking) return;

    this.restartTimerId = window.setTimeout(() => {
      this.restartTimerId = null;
      if ((this.enabled || this.wakeGuardActive) && !this.isSpeaking && !this.recognitionRunning) {
        this.startRecognitionInternal();
      }
    }, delayMs);
  }

  stopRecognitionInternal(intentional = true) {
    this.intentionalStop = intentional;
    if (!this.recognition) return;
    try {
      this.recognition.abort();
    } catch {
      try {
        this.recognition.stop();
      } catch {
        // Ignore already-stopped recognition instance
      }
    }
    this.recognitionRunning = false;
  }

  startRecognitionInternal() {
    if ((!this.enabled && !this.wakeGuardActive) || !this.micEnabled || this.isSpeaking || this.recognitionRunning) return;

    const SpeechRecognitionCtor = this.getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) return;

    const recognition = new SpeechRecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;
    recognition.lang = this.lang;

    recognition.onstart = () => {
      if (this.recognition !== recognition) return;
      this.recognitionRunning = true;
      this.intentionalStop = false;
    };

    recognition.onsoundstart = () => {
      if (this.recognition === recognition) this.onAudioActivity(true);
    };
    recognition.onspeechstart = () => {
      if (this.recognition === recognition) this.onAudioActivity(true);
    };
    recognition.onsoundend = () => {
      if (this.recognition === recognition) this.onAudioActivity(false);
    };
    recognition.onspeechend = () => {
      if (this.recognition === recognition) this.onAudioActivity(false);
    };

    recognition.onresult = (event) => {
      if (this.recognition !== recognition) return;
      // CRUCIAL ECHO GUARD: Ignore any speech captured while Mila is speaking or during echo tail
      if (this.shouldIgnoreInput()) {
        return;
      }

      let interimText = '';
      let finalText = '';
      let topConfidence = 1;
      const finalAlternatives = [];

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const topTranscript = result[0]?.transcript || '';
        const rawConf = typeof result[0]?.confidence === 'number' ? result[0].confidence : 0;
        if (result.isFinal) {
          finalText += ` ${topTranscript}`;
          if (rawConf > 0) topConfidence = rawConf;
          for (let a = 0; a < result.length; a += 1) {
            const alt = String(result[a]?.transcript || '').trim();
            if (alt && !finalAlternatives.includes(alt)) {
              finalAlternatives.push(alt);
            }
          }
        } else {
          interimText += ` ${topTranscript}`;
        }
      }

      if (interimText.trim()) {
        this.handleTranscript(interimText.trim(), { isFinal: false });
      }
      if (finalText.trim()) {
        this.handleTranscript(finalText.trim(), {
          isFinal: true,
          alternatives: finalAlternatives,
          confidence: topConfidence,
        });
      }
    };

    recognition.onerror = (event) => {
      if (this.recognition !== recognition) return;
      const code = event?.error || 'unknown';
      this.recognitionRunning = false;

      if (this.intentionalStop || this.isSpeaking) {
        return;
      }

      if (FATAL_ERRORS.has(code)) {
        const wasWakeGuardOnly = !this.enabled && this.wakeGuardActive;
        this.enabled = false;
        this.wakeGuardActive = false;
        this.micEnabled = false;
        this.clearActiveWindow();
        if (!wasWakeGuardOnly) {
          this.onPermissionNeeded('microphone');
          this.setMode('error', `Mic blocked (${code}) — click Setup Mic & Camera`);
          this.onLog('ERR', `SpeechRecognition stopped (${code}). Use "Setup Mic & Camera" to grant permission in a Chrome tab.`);
        }
        return;
      }

      // Recoverable errors: no-speech, network, aborted
      if (code !== 'no-speech' && code !== 'aborted') {
        this.onLog('SYS', `SpeechRecognition recoverable error (${code}); restarting...`);
      }
      this.scheduleRestart(RESTART_BACKOFF_MS);
    };

    recognition.onend = () => {
      if (this.recognition !== recognition) return;
      this.recognitionRunning = false;
      if ((!this.enabled && !this.wakeGuardActive) || this.isSpeaking) return;
      // Auto-restart continuous recognition cleanly
      this.scheduleRestart(RESTART_BACKOFF_MS);
    };

    this.recognition = recognition;
    try {
      recognition.start();
    } catch {
      this.recognitionRunning = false;
      this.scheduleRestart(500);
    }
  }

  // =========================================================================
  // Dual-Layer TTS Self-Echo Guard
  // =========================================================================

  shouldIgnoreInput() {
    if (this.isSpeaking) return true;
    if (Date.now() < this.ignoreUntilTs) return true;
    return false;
  }

  clearTtsTimers() {
    if (this.ttsWatchdogId !== null) {
      window.clearTimeout(this.ttsWatchdogId);
      this.ttsWatchdogId = null;
    }
    if (this.ttsCooldownTimerId !== null) {
      window.clearTimeout(this.ttsCooldownTimerId);
      this.ttsCooldownTimerId = null;
    }
  }

  pickBestVoice(langCode) {
    if (!window.speechSynthesis?.getVoices) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return null;
    const base = langCode.split('-')[0].toLowerCase();
    return (
      voices.find((v) => v.lang?.toLowerCase() === langCode.toLowerCase()) ||
      voices.find((v) => v.lang?.toLowerCase().startsWith(base)) ||
      null
    );
  }

  /**
   * Speaks a short confirmation via window.speechSynthesis while muting/pausing
   * SpeechRecognition so Jarvis NEVER triggers on its own voice.
   */
  speak(text, { returnToMode = null } = {}) {
    if (!text) return Promise.resolve();

    const targetModeAfter = returnToMode || (this.activeTimeoutId ? 'listening' : 'standby');

    // 1. Immediately mute recognition BEFORE speaking
    this.isSpeaking = true;
    this.clearRestartTimer();
    this.clearTtsTimers();
    this.stopRecognitionInternal(true);
    this.setMode('speaking', `Speaking: "${text}"`);

    const token = ++this.speechToken;
    return new Promise((resolve) => {
      let finished = false;

      const finishSpeech = (fromWatchdog = false) => {
        if (finished) return;
        finished = true;
        this.clearTtsTimers();

        if (token !== this.speechToken) {
          resolve();
          return;
        }

        if (fromWatchdog && window.speechSynthesis) {
          try {
            window.speechSynthesis.cancel();
          } catch {
            // Ignore cancel failure
          }
        }

        // Keep brief acoustic echo-tail guard after speaker stops
        this.ignoreUntilTs = Date.now() + ECHO_COOLDOWN_MS;

        this.ttsCooldownTimerId = window.setTimeout(() => {
          this.ttsCooldownTimerId = null;
          this.isSpeaking = false;
          this.ignoreUntilTs = 0;

          if (this.enabled) {
            if (this.directMode) {
              this.setMode('listening', 'Direct mode active — speak any command');
            } else {
              const stayListening = targetModeAfter === 'listening' && this.activeExpiresAt > 0;
              if (stayListening) {
                // Give the user a full 8-second window after Mila finishes speaking
                this.enterActiveWindow(ACTIVE_WINDOW_MS);
              } else {
                this.setMode('standby', 'Standing by for wake-word');
              }
            }
            this.startRecognitionInternal();
          } else {
            this.setMode('off', 'Voice assistant paused');
          }
          resolve();
        }, ECHO_COOLDOWN_MS);
      };

      if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') {
        finishSpeech();
        return;
      }

      try {
        window.speechSynthesis.cancel();
        const utterance = new window.SpeechSynthesisUtterance(text);
        utterance.lang = this.lang;
        utterance.rate = 1.05;
        utterance.pitch = 1.0;

        const matchedVoice = this.pickBestVoice(this.lang);
        if (matchedVoice) {
          utterance.voice = matchedVoice;
        }

        utterance.onend = () => finishSpeech(false);
        utterance.onerror = () => finishSpeech(false);

        // Watchdog guarantees mic never stays stuck muted if Chrome drops onend
        const watchdogMs = Math.max(2800, text.length * 160);
        this.ttsWatchdogId = window.setTimeout(() => finishSpeech(true), watchdogMs);

        window.speechSynthesis.speak(utterance);
      } catch {
        finishSpeech();
      }
    });
  }

  // =========================================================================
  // 8-Second Active Command Window
  // =========================================================================

  clearActiveWindow() {
    if (this.activeTimeoutId !== null) {
      window.clearTimeout(this.activeTimeoutId);
      this.activeTimeoutId = null;
    }
    if (this.activeTickIntervalId !== null) {
      window.clearInterval(this.activeTickIntervalId);
      this.activeTickIntervalId = null;
    }
    this.activeExpiresAt = 0;
    this.onActiveTimerTick(0, ACTIVE_WINDOW_MS);
  }

  enterActiveWindow(durationMs = ACTIVE_WINDOW_MS) {
    this.clearActiveWindow();
    this.activeExpiresAt = Date.now() + durationMs;
    this.onActiveTimerTick(durationMs, durationMs);

    if (!this.isSpeaking) {
      this.setMode('listening', 'Listening for command (8s)...');
    }

    this.activeTickIntervalId = window.setInterval(() => {
      const remaining = Math.max(0, this.activeExpiresAt - Date.now());
      this.onActiveTimerTick(remaining, durationMs);
    }, 100);

    this.activeTimeoutId = window.setTimeout(() => {
      this.clearActiveWindow();
      if (this.enabled && !this.isSpeaking) {
        this.setMode('standby', 'Active window ended — standing by');
        this.onLog('SYS', 'Active window timed out (8s). Returned to wake-word standby.');
      }
    }, durationMs);
  }

  // =========================================================================
  // Transcript Processing & Command Execution
  // =========================================================================

  isDuplicateUtterance(key) {
    const now = Date.now();
    if (key === this.lastProcessedKey && now - this.lastProcessedTs < 900) {
      return true;
    }
    this.lastProcessedKey = key;
    this.lastProcessedTs = now;
    return false;
  }

  async handleTranscript(rawText, { isFinal = true, alternatives = [], confidence = 1 } = {}) {
    const text = String(rawText || '').trim();
    if (!text) return { ignored: true, reason: 'empty' };

    if (this.shouldIgnoreInput()) {
      this.onLog('SYS', `[Muted during TTS] Ignored self-echo: "${text}"`);
      return { ignored: true, reason: 'tts_muted' };
    }

    this.onTranscript({ text, isFinal, mode: this.mode });

    // During Critical Mode Phase 1 check-in, allow instant "Cancel" / "I'm okay"
    // WITHOUT requiring a wake-word (even on interim speech for fastest response!)
    if (this.isInCriticalCheckin() && isCriticalCancelPhrase(text)) {
      this.onLog('VOICE', `Critical Mode canceled by voice ("${text}")`);
      this.onCriticalCancel('voice');
      return { canceledCritical: true, transcript: text };
    }

    // Only execute commands on final results to avoid partial misfires on interim dictation
    if (!isFinal) {
      return { ignored: false, interim: true };
    }

    const effConfidence = typeof confidence === 'number' && confidence > 0 ? confidence : 1;
    if (effConfidence < this.minConfidence) {
      this.onLog('VOICE', `Ignored low-confidence audio (${Math.round(effConfidence * 100)}%): "${text}"`);
      return { ignored: true, reason: 'low_confidence', confidence: effConfidence };
    }

    if (this.isDuplicateUtterance(text.toLowerCase())) {
      return { ignored: true, reason: 'duplicate' };
    }

    const candidates = [text, ...alternatives.filter((a) => a && a !== text)];

    // =========================================================================
    // ALWAYS-ON "MILA" WAKE GUARD (Yandex Alisa Mode while Voice is turned OFF)
    // =========================================================================
    if (!this.enabled) {
      if (!this.alwaysOnWake) {
        return { ignored: true, reason: 'voice_off' };
      }

      let offWake = extractWakeWord(text);
      if (!offWake.matched && candidates.length > 1) {
        for (let i = 1; i < candidates.length; i += 1) {
          const altWake = extractWakeWord(candidates[i]);
          if (altWake.matched) {
            offWake = altWake;
            break;
          }
        }
      }

      if (!offWake.matched) {
        // Still allow urgent SOS emergency phrases even when Voice Assistant is turned OFF!
        const urgentWhileOff = this.findLocalCommand(candidates, { numbersVisible: Boolean(this.isNumbersVisible()) });
        if (urgentWhileOff && urgentWhileOff.type === 'TRIGGER_SOS') {
          return this.executeParsedCommand(urgentWhileOff);
        }
        return { ignored: true, reason: 'voice_off_no_wakeword' };
      }

      // Wake word heard while Voice Assistant was OFF -> turn it ON immediately!
      this.enabled = true;
      this.wakeGuardActive = false;
      this.micEnabled = true;
      this.onLog('VOICE', `Always-on wake word "${offWake.wakeWord}" heard while OFF — turning Voice ON!`);
      this.playWakeChime();
      this.enterActiveWindow(ACTIVE_WINDOW_MS);
      this.onAutoWake({ wakeWord: offWake.wakeWord, remainder: offWake.remainder, source: 'sidepanel' });
      if (!this.recognitionRunning && this.micPermissionGranted) {
        this.startRecognitionInternal();
      }

      if (offWake.remainder) {
        const remainderCandidates = [offWake.remainder];
        for (const alt of candidates) {
          const w = extractWakeWord(alt);
          if (w.matched && w.remainder && !remainderCandidates.includes(w.remainder)) {
            remainderCandidates.push(w.remainder);
          }
        }
        const chainedCmd = await this.resolveCommand(offWake.remainder, remainderCandidates);
        if (chainedCmd) {
          const execRes = await this.executeParsedCommand(chainedCmd);
          return { ...execRes, woke: true, autoStarted: true, wakeWord: offWake.wakeWord };
        }
      }

      if (this.voiceRepliesEnabled) {
        await this.speak(this.getLanguageConfig().prompts.wake, { returnToMode: 'listening' });
      }
      return { woke: true, autoStarted: true, wakeWord: offWake.wakeWord, command: null };
    }

    // Always-available safety & anti-fatigue commands work immediately even from Standby (no wake-word needed)
    const urgentLocal = this.findLocalCommand(candidates, { numbersVisible: Boolean(this.isNumbersVisible()) });
    if (
      urgentLocal &&
      (urgentLocal.type === 'TRIGGER_SOS' ||
        urgentLocal.type === 'PAUSE_TRACKING' ||
        urgentLocal.type === 'RESUME_TRACKING')
    ) {
      return this.executeParsedCommand(urgentLocal);
    }
    let wake = extractWakeWord(text);
    if (!wake.matched && candidates.length > 1) {
      for (let i = 1; i < candidates.length; i += 1) {
        const altWake = extractWakeWord(candidates[i]);
        if (altWake.matched) {
          wake = altWake;
          break;
        }
      }
    }

    const inActiveMode = this.directMode || this.mode === 'listening' || Date.now() < this.activeExpiresAt;
    const numbersVisible = Boolean(this.isNumbersVisible());
    const headCursorActive = Boolean(this.isHeadCursorActive());

    // Standby mode: normally require wake-word, EXCEPT:
    // - When numbered badges are visible: allow immediate "click 5" / "5" / "hide numbers"
    // - When Head Mouse is actively pointing at a target: allow immediate "click" / "click that" / "нажми" / "осыны бас"
    if (!inActiveMode) {
      if (!wake.matched) {
        if (numbersVisible || headCursorActive) {
          const directCmd = this.findLocalCommand(candidates, { numbersVisible });
          if (
            directCmd &&
            ((numbersVisible && (directCmd.type === 'CLICK_NUMBER' || directCmd.type === 'HIDE_NUMBERS')) ||
              (headCursorActive && directCmd.type === 'TRIGGER_MAGNET_CLICK'))
          ) {
            this.enterActiveWindow(ACTIVE_WINDOW_MS);
            return this.executeParsedCommand(directCmd);
          }
        }
        this.onTranscript({ text, isFinal: true, mode: this.mode, matchedAction: null });
        return { ignored: true, reason: 'standby_no_wakeword' };
      }

      this.onLog('VOICE', `Wake-word detected: "${wake.wakeWord}"`);
      this.enterActiveWindow(ACTIVE_WINDOW_MS);

      // Chained command: e.g., "Mila, click three"
      if (wake.remainder) {
        const remainderCandidates = [wake.remainder];
        for (const alt of candidates) {
          const w = extractWakeWord(alt);
          if (w.matched && w.remainder && !remainderCandidates.includes(w.remainder)) {
            remainderCandidates.push(w.remainder);
          }
        }
        const chainedCmd = await this.resolveCommand(wake.remainder, remainderCandidates);
        if (chainedCmd) {
          return this.executeParsedCommand(chainedCmd);
        }
      }

      if (this.voiceRepliesEnabled) {
        await this.speak(this.getLanguageConfig().prompts.wake, { returnToMode: 'listening' });
      } else {
        this.playEarcon(740, 0.09);
      }
      return { woke: true, command: null };
    }

    // Active or Direct mode (strip optional wake-word prefix)
    const commandText = wake.matched && wake.remainder ? wake.remainder : text;

    if (wake.matched && !wake.remainder) {
      if (!this.directMode) this.enterActiveWindow(ACTIVE_WINDOW_MS);
      if (this.voiceRepliesEnabled) {
        await this.speak(this.getLanguageConfig().prompts.wake, { returnToMode: 'listening' });
      } else {
        this.playEarcon(740, 0.09);
      }
      return { woke: true, refreshed: true };
    }

    const commandCandidates = [commandText];
    for (const alt of candidates) {
      const w = extractWakeWord(alt);
      const cleaned = w.matched && w.remainder ? w.remainder : alt;
      if (cleaned && !commandCandidates.includes(cleaned)) {
        commandCandidates.push(cleaned);
      }
    }

    const cmd = await this.resolveCommand(commandText, commandCandidates);
    if (!cmd) {
      this.onTranscript({ text: commandText, isFinal: true, mode: this.mode, matchedAction: 'No match' });
      this.onLog('VOICE', `Heard "${commandText}" (no matching command)`);
      return { matched: false, transcript: commandText };
    }

    return this.executeParsedCommand(cmd);
  }

  findLocalCommand(candidates, { numbersVisible = Boolean(this.isNumbersVisible()) } = {}) {
    for (const phrase of candidates) {
      const parsed = parseVoiceCommand(phrase, { numbersVisible });
      if (parsed) return parsed;
    }
    return null;
  }

  /**
   * Resolves a phrase into a command: instant offline deterministic execution for explicit
   * number clicks / badges / sleep, and Gemini AI for dynamic natural requests & answers.
   */
  async resolveCommand(text, candidates = [text]) {
    const local = this.findLocalCommand(candidates);
    // Explicit number clicks, badge toggles, sleep, and point-and-speak Head Mouse clicks execute instantly (<10ms)
    if (
      local &&
      (local.type === 'SLEEP' ||
        local.type === 'TRIGGER_SOS' ||
        local.type === 'PAUSE_TRACKING' ||
        local.type === 'RESUME_TRACKING' ||
        local.type === 'SET_CONTROL_MODE' ||
        local.type === 'CLICK_NUMBER' ||
        local.type === 'SHOW_NUMBERS' ||
        local.type === 'HIDE_NUMBERS' ||
        (local.type === 'TRIGGER_MAGNET_CLICK' && this.isHeadCursorActive()))
    ) {
      return local;
    }

    const aiAvailable = typeof this.interpretWithAI === 'function';
    if (aiAvailable && (!local || this.isAiFirst())) {
      this.onThinking(true, text);
      try {
        const aiCmd = await this.interpretWithAI(text);
        if (aiCmd) return aiCmd;
      } catch (err) {
        this.onLog('ERR', `AI unavailable, using offline commands: ${err?.message || err}`);
      } finally {
        this.onThinking(false, text);
      }
    }
    return local;
  }

  /**
   * Runs a typed or spoken phrase directly (no wake-word needed) — used by the
   * "Ask Mila" text box so users without a microphone get the same AI brain.
   */
  async runCommandText(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return { matched: false };
    this.onTranscript({ text, isFinal: true, mode: this.mode });
    const wake = extractWakeWord(text);
    const commandText = wake.matched && wake.remainder ? wake.remainder : text;
    const cmd = await this.resolveCommand(commandText);
    if (!cmd) {
      this.onTranscript({ text: commandText, isFinal: true, mode: this.mode, matchedAction: 'No match' });
      return { matched: false, transcript: commandText };
    }
    return this.executeParsedCommand(cmd);
  }

  async executeParsedCommand(cmd) {
    const prompts = this.getLanguageConfig().prompts;
    const actionLabel =
      cmd.type === 'CLICK_NUMBER'
        ? `Click #${cmd.number}`
        : cmd.type === 'CLICK_ELEMENT'
          ? `Click "${cmd.label}"`
          : cmd.type === 'CLICK_POINT'
            ? `Click screen (${cmd.x}, ${cmd.y})`
            : cmd.type === 'TRIGGER_MAGNET_CLICK'
              ? 'Click pointed target'
              : cmd.type === 'TYPE_TEXT'
            ? `${cmd.submit ? 'Search' : 'Type'} "${cmd.text}"`
            : cmd.type === 'SCROLL'
              ? `Scroll ${cmd.direction}`
              : cmd.type === 'PAUSE_TRACKING'
                ? 'Pause Tracking'
                : cmd.type === 'RESUME_TRACKING'
                  ? 'Resume Tracking'
                  : cmd.type === 'SET_CONTROL_MODE'
                    ? `${cmd.mode === 'scroll' ? 'Auto-Scroll' : 'Cursor'} Mode`
                    : cmd.type === 'TRIGGER_SOS'
                      ? 'Emergency SOS Alert'
                      : cmd.type === 'OPEN_URL'
                ? `Open ${cmd.url}`
                : cmd.type === 'AI_ANSWER'
                  ? 'Answer'
                  : cmd.type;
    this.onTranscript({
      text: cmd.raw || cmd.type,
      isFinal: true,
      mode: this.mode,
      matchedAction: cmd.viaAI ? `${actionLabel} · AI` : actionLabel,
      reply: cmd.reply || '',
    });

    if (cmd.type === 'SLEEP') {
      this.clearActiveWindow();
      this.directMode = false;
      this.onLog('VOICE', `Command: SLEEP ("${cmd.raw}")`);
      if (this.voiceRepliesEnabled) {
        await this.speak(cmd.reply || prompts.sleep, { returnToMode: 'standby' });
      } else {
        this.setMode('standby', 'Standing by for wake-word');
      }
      return { executed: true, command: cmd };
    }

    if (!this.directMode) {
      this.enterActiveWindow(ACTIVE_WINDOW_MS);
    }
    this.onLog('VOICE', `Command: ${cmd.type} ("${cmd.raw}")`);

    const outcome = await this.onCommand(cmd);

    if (outcome?.ok) {
      if (!this.voiceRepliesEnabled) {
        this.playEarcon(880, 0.08);
      } else {
        let reply = cmd.reply || '';
        if (!reply && cmd.type === 'SHOW_NUMBERS') reply = prompts.numbersShown;
        else if (!reply && cmd.type === 'HIDE_NUMBERS') reply = prompts.numbersHidden;
        else if (!reply && cmd.type === 'CLICK_NUMBER') reply = prompts.clicked(cmd.number);
        else if (!reply && cmd.type === 'TRIGGER_MAGNET_CLICK') reply = prompts.typed ? 'Clicked' : '';
        else if (!reply && cmd.type === 'SCROLL') reply = prompts.scrolled(cmd.direction);
        else if (!reply && cmd.type === 'NAV_BACK') reply = prompts.back;
        else if (!reply && cmd.type === 'TYPE_TEXT') reply = prompts.typed;

        if (reply) {
          await this.speak(reply, { returnToMode: 'listening' });
        }
      }
    }

    return { executed: true, command: cmd, outcome };
  }

  /**
   * Called when MV3 Offscreen Document detects "Mila" in the background while Side Panel was closed/off.
   */
  async wakeFromExternal({ wakeWord = 'mila', remainder = '', text = '', source = 'offscreen', alreadyExecuted = false } = {}) {
    this.micPermissionGranted = true;
    this.wakeGuardActive = false;
    this.enabled = true;
    this.micEnabled = true;
    this.onLog('VOICE', `Background wake "${wakeWord}" (${source}) — Voice Assistant turned ON!`);
    if (text) {
      this.onTranscript({ text, isFinal: true, mode: 'listening' });
    }
    this.playWakeChime();
    this.enterActiveWindow(ACTIVE_WINDOW_MS);
    this.onAutoWake({ wakeWord, remainder, source });
    if (!this.recognitionRunning) {
      this.startRecognitionInternal();
    }
    if (remainder && !alreadyExecuted) {
      const cmd = await this.resolveCommand(remainder, [remainder]);
      if (cmd) {
        const execRes = await this.executeParsedCommand(cmd);
        return { ...execRes, woke: true, autoStarted: true, wakeWord };
      }
    }
    return { woke: true, autoStarted: true, wakeWord };
  }

  /**
   * Public simulation hook for mic-less demos & automated live E2E tests.
   * Passes through the exact same echo-guard, wake-word, and parser pipeline.
   */
  simulateTranscript(text, { isFinal = true, confidence = 1, alternatives = [], preserveOffState = false } = {}) {
    if (!this.enabled && !preserveOffState) {
      this.enabled = true;
      this.setMode('standby', 'Simulated voice mode active');
    }
    return this.handleTranscript(text, { isFinal, confidence, alternatives });
  }

  /**
   * Simulates hearing speech while Voice Assistant is explicitly turned OFF (Yandex Alisa wake test).
   */
  simulateWakeWhileOff(text, { isFinal = true, confidence = 1, alternatives = [] } = {}) {
    return this.handleTranscript(text, { isFinal, confidence, alternatives });
  }
}
