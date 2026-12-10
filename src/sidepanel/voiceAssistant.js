// Qoldau "Mila" Voice Assistant Engine
// Runs inside the MV3 Side Panel using Web Speech API (SpeechRecognition + speechSynthesis).
// Features: continuous listening, EN/RU/KK switching, wake-word + 8s active window,
// chained commands, automatic restart, and strict dual-layer TTS self-echo muting.

import { extractWakeWord, isCriticalCancelPhrase, parseVoiceCommand } from './voiceParser.js';
import { parseConfirmationReply } from './aiSafety.js';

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
      scrolled: (dir) =>
        ({ up: 'Scrolling up', down: 'Scrolling down', top: 'Top of page', bottom: 'End of page' })[dir] || 'Scrolling',
      pressed: 'Clicked',
      back: 'Going back',
      typed: 'Text entered',
      keyboardShown: 'Keyboard open',
      keyboardHidden: 'Keyboard closed',
      boardShown: 'Phrase board open',
      boardHidden: 'Phrase board closed',
      notUnderstood: 'Say that again',
      confirm: (summary) => `Please confirm: ${summary}. Say yes or no.`,
      cancelled: 'Cancelled',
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
      scrolled: (dir) =>
        ({ up: 'Листаю вверх', down: 'Листаю вниз', top: 'Наверх', bottom: 'В конец' })[dir] || 'Листаю',
      pressed: 'Нажато',
      back: 'Назад',
      typed: 'Текст введён',
      keyboardShown: 'Клавиатура открыта',
      keyboardHidden: 'Клавиатура закрыта',
      boardShown: 'Доска фраз открыта',
      boardHidden: 'Доска фраз закрыта',
      notUnderstood: 'Повтори команду',
      confirm: (summary) => `Подтвердите: ${summary}. Скажите да или нет.`,
      cancelled: 'Отменено',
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
      scrolled: (dir) => ({ up: 'Жоғары', down: 'Төмен', top: 'Басына', bottom: 'Соңына' })[dir] || 'Айналдыру',
      pressed: 'Басылды',
      back: 'Артқа',
      typed: 'Мәтін енгізілді',
      keyboardShown: 'Пернетақта ашылды',
      keyboardHidden: 'Пернетақта жабылды',
      boardShown: 'Сөз тақтасы ашылды',
      boardHidden: 'Сөз тақтасы жабылды',
      notUnderstood: 'Қайталап айтыңыз',
      confirm: (summary) => `Растаңыз: ${summary}. Иә немесе жоқ деңіз.`,
      cancelled: 'Тоқтатылды',
    },
  },
};

const ACTIVE_WINDOW_MS = 8000;
const CONFIRMATION_TIMEOUT_MS = 20000;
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
    assessCommand = null,
    onConfirmationChange = () => {},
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
    this.assessCommand = assessCommand;
    this.onConfirmationChange = onConfirmationChange;
    this.pendingConfirmation = null;

    this.enabled = false;
    this.micEnabled = false;
    this.minConfidence = 0.45; // Confidence threshold to avoid noise false triggers while tolerating impaired speech
    this.directMode = false; // When true, commands execute immediately without requiring a wake-word
    this.voiceRepliesEnabled = true; // Can be toggled off for instant chime-only feedback without TTS mute delay
    this.mode = 'off'; // 'off' | 'standby' | 'listening' | 'speaking' | 'error'
    this.isSpeaking = false;
    this.ignoreUntilTs = 0;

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
      detail,
    });
  }

  setDirectMode(enabled) {
    this.directMode = Boolean(enabled);
    if (this.enabled && !this.isSpeaking) {
      this.setMode(
        this.directMode ? 'listening' : 'standby',
        this.directMode ? 'Direct commands active — speak any command' : `Standby — say "Mila" or "Мила"`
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

    if (this.enabled && this.micEnabled) {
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

    if (!skipPermissionCheck) {
      const hasMic = await this.ensureMicrophonePermission();
      if (!hasMic) {
        this.onPermissionNeeded('microphone');
        this.setMode('error', 'Microphone setup needed — click Setup Mic & Camera');
        return false;
      }
    }

    this.enabled = true;
    this.micEnabled = true;
    this.setMode(
      this.directMode ? 'listening' : 'standby',
      this.directMode
        ? `Direct mode (${this.getLanguageConfig().short}) — speak any command`
        : `Standby (${this.getLanguageConfig().short}) — say "Mila" or "Мила"`
    );
    this.onLog('SYS', `Voice enabled (${this.lang}, mode: ${this.directMode ? 'Direct' : 'Wake-Word'}).`);
    this.startRecognitionInternal();
    return true;
  }

  stop() {
    this.enabled = false;
    this.micEnabled = false;
    this.clearActiveWindow();
    this.clearRestartTimer();
    this.clearTtsTimers();
    this.stopRecognitionInternal(true);
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    this.isSpeaking = false;
    this.setMode('off', 'Voice assistant paused');
    this.onLog('SYS', 'Mila Voice stopped.');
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
    if (!this.enabled || this.isSpeaking) return;

    this.restartTimerId = window.setTimeout(() => {
      this.restartTimerId = null;
      if (this.enabled && !this.isSpeaking && !this.recognitionRunning) {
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
    if (!this.enabled || !this.micEnabled || this.isSpeaking || this.recognitionRunning) return;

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
        this.enabled = false;
        this.micEnabled = false;
        this.clearActiveWindow();
        this.onPermissionNeeded('microphone');
        this.setMode('error', `Mic blocked (${code}) — click Setup Mic & Camera`);
        this.onLog(
          'ERR',
          `SpeechRecognition stopped (${code}). Use "Setup Mic & Camera" to grant permission in a Chrome tab.`
        );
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
      if (!this.enabled || this.isSpeaking) return;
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
  speak(text, { returnToMode = null, lang = null } = {}) {
    if (!text) return Promise.resolve();

    const targetModeAfter = returnToMode || (this.activeTimeoutId ? 'listening' : 'standby');

    // 1. Immediately mute recognition BEFORE speaking
    this.isSpeaking = true;
    this.clearRestartTimer();
    this.clearTtsTimers();
    this.stopRecognitionInternal(true);
    this.setMode('speaking', `Speaking: "${text}"`);

    return new Promise((resolve) => {
      let finished = false;

      const finishSpeech = (fromWatchdog = false) => {
        if (finished) return;
        finished = true;
        this.clearTtsTimers();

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
        const speechLang = lang || this.lang;
        utterance.lang = speechLang;
        utterance.rate = 1.05;
        utterance.pitch = 1.0;

        const matchedVoice = this.pickBestVoice(speechLang);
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

    // While a risky AI action waits for approval, the next final phrase is the answer
    // (no wake-word needed). Unclear speech is ignored so noise can never approve it.
    if (this.pendingConfirmation) {
      if (!isFinal) return { ignored: false, interim: true };
      const candidates = [text, ...alternatives.filter((a) => a && a !== text)];
      return this.answerConfirmationFromSpeech(candidates);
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
        local.type === 'KEYBOARD' ||
        local.type === 'AAC_BOARD' ||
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
    if (this.pendingConfirmation) return this.answerConfirmationFromSpeech([text]);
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

    if (cmd.viaAI && typeof this.assessCommand === 'function') {
      let verdict;
      try {
        verdict = await this.assessCommand(cmd);
      } catch (err) {
        // Fail closed: if we cannot assess the action, ask the user.
        verdict = { requiresConfirmation: true, reason: 'assessment_failed', summary: actionLabel };
        this.onLog('ERR', `Safety check failed: ${err?.message || err}`);
      }
      if (verdict?.requiresConfirmation) {
        const approved = await this.requestConfirmation(cmd, verdict);
        if (!approved) {
          this.onLog('SAFETY', `AI action ${cmd.type} not confirmed — skipped (${verdict.reason}).`);
          this.onTranscript({
            text: cmd.raw || cmd.type,
            isFinal: true,
            mode: this.mode,
            matchedAction: `${actionLabel} · ${prompts.cancelled}`,
            reply: prompts.cancelled,
          });
          if (this.voiceRepliesEnabled) await this.speak(prompts.cancelled, { returnToMode: 'listening' });
          return { executed: false, cancelled: true, command: cmd };
        }
        this.onLog('SAFETY', `AI action ${cmd.type} confirmed by user.`);
      }
    }

    const outcome = await this.onCommand(cmd);

    if (outcome?.ok) {
      if (!this.voiceRepliesEnabled) {
        this.playEarcon(880, 0.08);
      } else {
        let reply = cmd.reply || '';
        if (!reply && cmd.type === 'SHOW_NUMBERS') reply = prompts.numbersShown;
        else if (!reply && cmd.type === 'HIDE_NUMBERS') reply = prompts.numbersHidden;
        else if (!reply && cmd.type === 'CLICK_NUMBER') reply = prompts.clicked(cmd.number);
        else if (!reply && cmd.type === 'TRIGGER_MAGNET_CLICK') reply = prompts.pressed;
        else if (!reply && cmd.type === 'SCROLL') reply = prompts.scrolled(cmd.direction);
        else if (!reply && cmd.type === 'NAV_BACK') reply = prompts.back;
        else if (!reply && cmd.type === 'TYPE_TEXT') reply = prompts.typed;
        else if (!reply && cmd.type === 'AAC_BOARD') {
          reply = outcome?.result?.response?.visible ? prompts.boardShown : prompts.boardHidden;
        } else if (!reply && cmd.type === 'KEYBOARD') {
          reply = outcome?.result?.response?.visible ? prompts.keyboardShown : prompts.keyboardHidden;
        }

        if (reply) {
          await this.speak(reply, { returnToMode: 'listening' });
        }
      }
    }

    return { executed: true, command: cmd, outcome };
  }

  /**
   * Asks the user to approve a risky AI action. Resolves true only on an explicit
   * "yes" (voice, typed or button); "no", silence or a timeout resolve false.
   */
  requestConfirmation(cmd, verdict = {}) {
    if (this.pendingConfirmation) this.resolveConfirmation(false, 'superseded');
    const prompts = this.getLanguageConfig().prompts;
    const summary = verdict.summary || cmd.type;
    return new Promise((resolve) => {
      const timerId = setTimeout(() => this.resolveConfirmation(false, 'timeout'), CONFIRMATION_TIMEOUT_MS);
      this.pendingConfirmation = { resolve, timerId, cmd, summary, reason: verdict.reason || '' };
      this.onLog('SAFETY', `Waiting for confirmation: ${summary} (${verdict.reason || 'risky action'})`);
      this.onConfirmationChange({ pending: true, summary, reason: verdict.reason || '', cmd });
      if (!this.directMode) this.enterActiveWindow(CONFIRMATION_TIMEOUT_MS);
      if (this.voiceRepliesEnabled) {
        this.speak(prompts.confirm(summary), { returnToMode: 'listening' });
      } else {
        this.playEarcon(520, 0.12);
      }
    });
  }

  resolveConfirmation(approved, source = 'button') {
    const pending = this.pendingConfirmation;
    if (!pending) return false;
    this.pendingConfirmation = null;
    clearTimeout(pending.timerId);
    this.onLog('SAFETY', `Confirmation ${approved ? 'approved' : 'declined'} (${source}).`);
    this.onConfirmationChange({ pending: false, approved: Boolean(approved), summary: pending.summary, source });
    pending.resolve(Boolean(approved));
    return true;
  }

  answerConfirmationFromSpeech(candidates) {
    for (const phrase of candidates) {
      const answer = parseConfirmationReply(phrase);
      if (answer) {
        this.resolveConfirmation(answer === 'yes', 'voice');
        return { confirmation: answer, transcript: phrase };
      }
    }
    this.onLog('SAFETY', `Unclear answer "${candidates[0]}" — say yes or no.`);
    return { ignored: true, reason: 'confirmation_unclear' };
  }

  /**
   * Public simulation hook for mic-less demos & automated live E2E tests.
   * Passes through the exact same echo-guard, wake-word, and parser pipeline.
   */
  simulateTranscript(text, { isFinal = true, confidence = 1, alternatives = [] } = {}) {
    if (!this.enabled) {
      this.enabled = true;
      this.setMode('standby', 'Simulated voice mode active');
    }
    return this.handleTranscript(text, { isFinal, confidence, alternatives });
  }
}
