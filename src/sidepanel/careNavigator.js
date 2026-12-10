// Qoldau Care Navigator (side panel tab)
// Non-diagnostic wellness helper: the child or parent describes how they feel,
// an optional 3 s on-device comfort check reads MediaPipe blendshapes (no video
// leaves the browser), offline red-flag triage points to 103 / 112, Gemini
// (if enabled) suggests gentle comfort steps, and a map lists nearby care centers.

import {
  DEFAULT_LOCATION,
  analyzeCareWithGemini,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsSearchUrl,
  detectRedFlags,
  findBestCareCenters,
  summarizeBiometricSamples,
} from './careEngine.js';
import { CareMapCanvas } from './careMap.js';

/**
 * Wires up the Care tab. Returns the hooks the rest of the side panel needs.
 * @param {object} deps shared side-panel services
 */
export function initCareNavigator({
  aiBrain,
  voiceAssistant,
  headTracker,
  appendLog,
  tr,
  tabPanels,
  permissionBanner,
}) {
  const careStatusChip = document.getElementById('care-status-chip');
  const careEmergencyBanner = document.getElementById('care-emergency-banner');
  const careFeelingChips = Array.from(document.querySelectorAll('.care-chip'));
  const careVoiceFeelingBtn = document.getElementById('care-voice-feeling-btn');
  const careVoiceConditionBtn = document.getElementById('care-voice-condition-btn');
  const careFeelingInput = document.getElementById('care-feeling-input');
  const careConditionInput = document.getElementById('care-condition-input');
  const careBioBadge = document.getElementById('care-bio-badge');
  const bioEyeVal = document.getElementById('bio-eye-val');
  const bioEyeBar = document.getElementById('bio-eye-bar');
  const bioTensionVal = document.getElementById('bio-tension-val');
  const bioTensionBar = document.getElementById('bio-tension-bar');
  const bioPostureVal = document.getElementById('bio-posture-val');
  const bioPostureBar = document.getElementById('bio-posture-bar');
  const careScanBtn = document.getElementById('care-scan-btn');
  const careAnalyzeBtn = document.getElementById('care-analyze-btn');
  const careResultCard = document.getElementById('care-result-card');
  const careResultTitle = document.getElementById('care-result-title');
  const careUrgencyChip = document.getElementById('care-urgency-chip');
  const careResultSummary = document.getElementById('care-result-summary');
  const careStepsList = document.getElementById('care-steps-list');
  const careSpecialistText = document.getElementById('care-specialist-text');
  const careQuestionsList = document.getElementById('care-questions-list');
  const careSpeakBtn = document.getElementById('care-speak-btn');
  const careOpenMapsBtn = document.getElementById('care-open-maps-btn');
  const careLocateBtn = document.getElementById('care-locate-btn');
  const careLocationLabel = document.getElementById('care-location-label');
  const careMapCanvasEl = document.getElementById('care-map-canvas');
  const careCentersList = document.getElementById('care-centers-list');

  let careUserLocation = { ...DEFAULT_LOCATION };
  let careCenters = [];
  let careSelectedCenterId = null;
  let careLatestBio = null;
  let careBioScanActive = false;
  let careBioSamples = [];
  let careLastPlan = null;

  const careMap = new CareMapCanvas(careMapCanvasEl, {
    onSelectCenter: (center) => {
      careSelectedCenterId = center.id;
      renderCareCentersList();
    },
  });

  function updateBiometricMetersUI(bio) {
    if (!bio) return;
    if (bioEyeVal) bioEyeVal.textContent = `${bio.eyeStrain}% · ${bio.eyeStrainLabel}`;
    if (bioEyeBar) bioEyeBar.style.width = `${Math.max(4, Math.min(100, bio.eyeStrain))}%`;
    if (bioTensionVal) bioTensionVal.textContent = `${bio.facialTension}% · ${bio.facialTensionLabel}`;
    if (bioTensionBar) bioTensionBar.style.width = `${Math.max(4, Math.min(100, bio.facialTension))}%`;
    if (bioPostureVal) bioPostureVal.textContent = bio.postureLabel || 'Balanced';
    if (bioPostureBar) bioPostureBar.style.width = `${Math.max(4, Math.min(100, bio.postureScore ?? 80))}%`;
  }

  function handleLiveBiometricCue(bio) {
    if (!bio) return;
    if (careBioScanActive) {
      careBioSamples.push(bio);
      updateBiometricMetersUI(bio);
    } else if (tabPanels.care && !tabPanels.care.hidden) {
      careLatestBio = bio;
      updateBiometricMetersUI(bio);
      if (careBioBadge) {
        careBioBadge.dataset.state = 'tracking';
        careBioBadge.textContent = 'Live Camera';
      }
    }
  }

  async function runLocalBiometricScan() {
    if (careBioScanActive) return;
    careBioScanActive = true;
    careBioSamples = [];
    const startedCameraForScan = !headTracker.running;

    if (careScanBtn) {
      careScanBtn.disabled = true;
      careScanBtn.textContent = 'Scanning face cues (3s)...';
    }
    if (careBioBadge) {
      careBioBadge.dataset.state = 'listening';
      careBioBadge.textContent = 'Scanning...';
    }

    try {
      if (startedCameraForScan) {
        const ok = await headTracker.start();
        if (!ok) {
          if (careBioBadge) {
            careBioBadge.dataset.state = 'off';
            careBioBadge.textContent = 'Camera Needed';
          }
          appendLog('ERR', 'Allow camera access in Setup to scan local facial comfort cues.');
          return;
        }
      }

      await new Promise((resolve) => window.setTimeout(resolve, 3000));

      const summary = summarizeBiometricSamples(careBioSamples);
      if (summary) {
        careLatestBio = summary;
        updateBiometricMetersUI(summary);
        if (careBioBadge) {
          careBioBadge.dataset.state = 'tracking';
          careBioBadge.textContent = `Scanned (${summary.sampleCount} frames)`;
        }
        appendLog(
          'SYS',
          `Local wellness cues scanned: eye fatigue ${summary.eyeStrain}%, facial tension ${summary.facialTension}%, posture ${summary.postureLabel}.`
        );
      } else if (careBioBadge) {
        careBioBadge.dataset.state = 'off';
        careBioBadge.textContent = 'No Face Seen';
      }
    } finally {
      careBioScanActive = false;
      if (startedCameraForScan && headTracker.running) {
        await headTracker.stop({ silent: true });
      }
      if (careScanBtn) {
        careScanBtn.disabled = false;
        careScanBtn.textContent = 'Scan Face Cues (3s Local)';
      }
    }
  }

  function renderCareCentersList() {
    if (!careCentersList) return;
    careCentersList.innerHTML = '';
    if (!careCenters.length) {
      const empty = document.createElement('p');
      empty.className = 'helper-text';
      empty.textContent = 'Tap "Search on Maps" to find nearby care specialists.';
      careCentersList.appendChild(empty);
      return;
    }

    careCenters.forEach((center, idx) => {
      const item = document.createElement('div');
      item.className = `care-center-item${center.id === careSelectedCenterId ? ' is-selected' : ''}`;
      item.addEventListener('click', () => {
        careSelectedCenterId = center.id;
        careMap.selectCenter(center.id);
        renderCareCentersList();
      });

      const top = document.createElement('div');
      top.className = 'care-center-top';
      const nameEl = document.createElement('span');
      nameEl.className = 'care-center-name';
      nameEl.textContent = `#${idx + 1} ${center.name}`;
      const distEl = document.createElement('span');
      distEl.className = 'care-center-dist';
      distEl.textContent = `${center.distanceKm.toFixed(1)} km`;
      top.append(nameEl, distEl);

      const meta = document.createElement('p');
      meta.className = 'care-center-meta';
      meta.textContent = `${center.bestPractice}${center.address ? ` · ${center.address}` : ''}`;

      const actions = document.createElement('div');
      actions.className = 'care-center-actions';
      const phone = document.createElement('span');
      phone.className = 'disclaimer-text';
      phone.textContent =
        center.source === 'curated'
          ? `${center.phone ? `${center.phone} · ` : ''}${tr('careUnverified')}`
          : center.phone || 'OpenStreetMap listing';

      const routeBtn = document.createElement('button');
      routeBtn.className = 'care-route-btn';
      routeBtn.type = 'button';
      routeBtn.textContent = 'Route in Maps';
      routeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        chrome.tabs.create({ url: buildGoogleMapsDirectionsUrl(center, careUserLocation) });
      });

      actions.append(phone, routeBtn);
      item.append(top, meta, actions);
      careCentersList.appendChild(item);
    });
  }

  async function refreshCareMapCenters(queryText = '', urgent = false) {
    careCenters = await findBestCareCenters({
      lat: careUserLocation.lat,
      lng: careUserLocation.lng,
      queryText,
      urgent,
    });
    careSelectedCenterId = careCenters[0]?.id || null;
    careMap.setLightMode(document.body.classList.contains('light-theme'));
    careMap.setData({ userLoc: careUserLocation, centers: careCenters, selectedId: careSelectedCenterId });
    renderCareCentersList();
  }

  function locateUserForCareMap() {
    if (!navigator.geolocation) {
      if (careLocationLabel) careLocationLabel.textContent = 'Geolocation unavailable — showing Shymkent centers';
      return;
    }
    if (careLocateBtn) careLocateBtn.textContent = 'Locating...';
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        careUserLocation = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: `Your location (${pos.coords.latitude.toFixed(3)}, ${pos.coords.longitude.toFixed(3)})`,
          isDefault: false,
        };
        if (careLocationLabel) careLocationLabel.textContent = careUserLocation.label;
        if (careLocateBtn) careLocateBtn.textContent = 'Refresh GPS';
        const q = `${careFeelingInput?.value || ''} ${careConditionInput?.value || ''}`;
        await refreshCareMapCenters(q, detectRedFlags(q));
      },
      () => {
        if (careLocationLabel)
          careLocationLabel.textContent = 'Location not granted — showing curated Shymkent centers (not verified)';
        if (careLocateBtn) careLocateBtn.textContent = 'Use My Location';
      },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
    );
  }

  function renderCarePlanResult(plan) {
    if (!plan || !careResultCard) return;
    careLastPlan = plan;
    careResultCard.hidden = false;
    if (careResultTitle) careResultTitle.textContent = plan.title;
    if (careResultSummary) careResultSummary.textContent = plan.whatMayBeHappening;
    if (careSpecialistText) careSpecialistText.textContent = plan.specialistType;

    const isUrgent = plan.urgency === 'urgent_103';
    if (careEmergencyBanner) careEmergencyBanner.classList.toggle('is-urgent', isUrgent);
    if (careUrgencyChip) {
      careUrgencyChip.dataset.state = isUrgent ? 'error' : plan.urgency === 'consult_soon' ? 'listening' : 'standby';
      careUrgencyChip.textContent = isUrgent
        ? 'Urgent · 103'
        : plan.urgency === 'consult_soon'
          ? 'Consult Specialist'
          : 'Calm Support';
    }
    if (careStatusChip) {
      careStatusChip.dataset.state = plan.source?.startsWith('gemini') ? 'tracking' : 'off';
      careStatusChip.textContent = plan.source?.startsWith('gemini') ? 'Gemini Ready' : 'Offline Guide';
    }

    if (careStepsList) {
      careStepsList.innerHTML = '';
      (plan.gentleStepsNow || []).forEach((step) => {
        const li = document.createElement('li');
        li.textContent = step;
        careStepsList.appendChild(li);
      });
    }
    if (careQuestionsList) {
      careQuestionsList.innerHTML = '';
      (plan.questionsForDoctor || []).forEach((q) => {
        const li = document.createElement('li');
        li.textContent = q;
        careQuestionsList.appendChild(li);
      });
    }
  }

  async function runCareAnalysis() {
    const feeling = String(careFeelingInput?.value || '').trim();
    const knownCondition = String(careConditionInput?.value || '').trim();

    if (careAnalyzeBtn) {
      careAnalyzeBtn.disabled = true;
      careAnalyzeBtn.textContent = 'ANALYZING & FINDING CARE...';
    }

    try {
      // Save local-only support profile for user convenience (never sent unless user clicks Analyze)
      try {
        chrome.storage.local.set({ qoldauCareCondition: knownCondition });
      } catch {
        // Optional storage
      }

      const plan = await analyzeCareWithGemini({
        feeling,
        knownCondition,
        biometrics: careLatestBio,
        lang: voiceAssistant.lang,
        locationLabel: careUserLocation.label,
        aiBrain,
      });
      renderCarePlanResult(plan);

      const queryForMap = `${plan.specialistType} ${plan.mapSearchQuery} ${feeling} ${knownCondition}`;
      await refreshCareMapCenters(queryForMap, plan.urgency === 'urgent_103');
      appendLog('AI', `Care Navigator (${plan.source}): ${plan.title} -> ${plan.specialistType}`);
    } finally {
      if (careAnalyzeBtn) {
        careAnalyzeBtn.disabled = false;
        careAnalyzeBtn.textContent = 'ANALYZE WITH GEMINI & FIND CARE';
      }
    }
  }

  careFeelingChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      const pressed = chip.getAttribute('aria-pressed') === 'true';
      chip.setAttribute('aria-pressed', String(!pressed));
      const selected = careFeelingChips
        .filter((c) => c.getAttribute('aria-pressed') === 'true')
        .map((c) => c.dataset.feeling);
      if (careFeelingInput && selected.length) {
        careFeelingInput.value = selected.join('. ');
      }
    });
  });

  careScanBtn?.addEventListener('click', runLocalBiometricScan);
  careAnalyzeBtn?.addEventListener('click', () => {
    stopCareDictation();
    runCareAnalysis();
  });
  careLocateBtn?.addEventListener('click', locateUserForCareMap);

  // 1-tap Voice Dictation for Care Navigator fields (EN / RU / KZ)
  let careRecInstance = null;
  let careRecActiveBtn = null;
  let carePausedMainVoice = false;

  function stopCareDictation() {
    if (careRecInstance) {
      try {
        careRecInstance.onend = null;
        careRecInstance.onerror = null;
        careRecInstance.stop();
      } catch {
        // Ignore stop errors
      }
      careRecInstance = null;
    }
    if (careRecActiveBtn) {
      careRecActiveBtn.dataset.listening = 'false';
      const sp = careRecActiveBtn.querySelector('span');
      if (sp) sp.textContent = tr('speakBtn');
      careRecActiveBtn = null;
    }
    if (carePausedMainVoice) {
      carePausedMainVoice = false;
      voiceAssistant.start().catch(() => {});
    }
  }

  function toggleCareVoiceInput(targetInput, triggerBtn) {
    if (!targetInput || !triggerBtn) return;
    if (careRecActiveBtn === triggerBtn) {
      stopCareDictation();
      return;
    }
    stopCareDictation();

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      appendLog('ERR', 'Speech recognition is not supported in this browser context.');
      return;
    }

    // Pause main Mila listener temporarily so both don't contend for the mic
    if (voiceAssistant.enabled) {
      carePausedMainVoice = true;
      voiceAssistant.stop();
    }

    const baseText = targetInput.value.trim();
    const rec = new SpeechRec();
    rec.lang = voiceAssistant.lang || 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    careRecInstance = rec;
    careRecActiveBtn = triggerBtn;
    triggerBtn.dataset.listening = 'true';
    const labelSpan = triggerBtn.querySelector('span');
    if (labelSpan) labelSpan.textContent = tr('listeningBtn');
    targetInput.focus();

    rec.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0]?.transcript || '';
      }
      const clean = transcript.trim();
      if (clean) {
        targetInput.value = baseText ? `${baseText}. ${clean}` : clean;
        targetInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
    };

    rec.onerror = (event) => {
      if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
        permissionBanner.hidden = false;
        appendLog('ERR', 'Microphone access needed — tap Setup to allow mic.');
      }
      stopCareDictation();
    };

    rec.onend = () => {
      stopCareDictation();
    };

    try {
      rec.start();
    } catch {
      stopCareDictation();
    }
  }

  careVoiceFeelingBtn?.addEventListener('click', () => toggleCareVoiceInput(careFeelingInput, careVoiceFeelingBtn));
  careVoiceConditionBtn?.addEventListener('click', () =>
    toggleCareVoiceInput(careConditionInput, careVoiceConditionBtn)
  );
  careOpenMapsBtn?.addEventListener('click', () => {
    const q = careLastPlan?.mapSearchQuery || `${careConditionInput?.value || ''} specialist rehabilitation clinic`;
    chrome.tabs.create({ url: buildGoogleMapsSearchUrl(q, careUserLocation) });
  });
  careSpeakBtn?.addEventListener('click', () => {
    if (!careLastPlan || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const spoken = `${careLastPlan.title}. ${careLastPlan.whatMayBeHappening} Recommended specialist: ${careLastPlan.specialistType}.`;
      const u = new window.SpeechSynthesisUtterance(spoken);
      u.lang = voiceAssistant.lang || 'en-US';
      u.rate = 1.02;
      window.speechSynthesis.speak(u);
    } catch {
      // Ignore optional speech errors
    }
  });

  // Initialize Care Map & saved local profile on panel startup
  (async () => {
    try {
      const stored = await chrome.storage.local.get('qoldauCareCondition');
      if (careConditionInput && typeof stored?.qoldauCareCondition === 'string') {
        careConditionInput.value = stored.qoldauCareCondition;
      }
    } catch {
      // Optional storage
    }
    await refreshCareMapCenters('', false);
  })();

  return {
    handleLiveBiometricCue,
    setLightMode: (light) => careMap.setLightMode(light),
    render: () => careMap.render(),
  };
}
