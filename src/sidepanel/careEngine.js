// Qoldau Care Navigator Engine (Non-Diagnostic Wellness, Local Biometric Cues & Specialist Finder)
// IMPORTANT: Accessibility & care-navigation helper ONLY. Never diagnoses medical conditions or prescribes
// treatment. Face landmarks & blendshapes stay 100% on-device; only anonymous numeric cues are sent to Gemini.

import { computeEyeAspectRatio } from './headFilter.js';

export const DEFAULT_LOCATION = Object.freeze({
  lat: 42.3417,
  lng: 69.5901,
  label: 'Shymkent, Kazakhstan (Default)',
  isDefault: true,
});

// Curated starter list of Shymkent care centers. These entries were compiled by
// hand and have NOT been independently verified: names, addresses and phone
// numbers can be outdated, so the UI always labels them "not verified" and the
// user is pointed to 103 / 112 for emergencies. Keep `source: 'curated'`.
export const CURATED_CARE_CENTERS = Object.freeze([
  {
    id: 'shym-rehab-child',
    name: 'Областной детский реабилитационный центр г. Шымкент',
    shortName: 'Children Rehab Center',
    lat: 42.3264,
    lng: 69.6012,
    category: 'rehab',
    tags: ['neurology', 'rehab', 'cp', 'motor', 'tremor', 'physical', 'fatigue', 'speech'],
    bestPractice: 'Pediatric neuro-rehabilitation, cerebral palsy (ДЦП), motor therapy & adaptive care',
    address: 'Шымкент, мкр. Нурсат / ул. Байдибек би',
    phone: '+7 (7252) 53-42-10',
  },
  {
    id: 'shym-qamqorlyq',
    name: 'Реабилитационный центр «Қамқорлық» (Шымкент)',
    shortName: 'Qamqorlyq Rehab',
    lat: 42.3498,
    lng: 69.6195,
    category: 'rehab',
    tags: ['rehab', 'neurology', 'cp', 'motor', 'speech', 'defectology', 'autism', 'sensory'],
    bestPractice: 'Multidisciplinary pediatric rehab, speech therapy (логопед), occupational & sensory therapy',
    address: 'Шымкент, мкр. Нурсат (Областная детская больница)',
    phone: '103 / Registry',
  },
  {
    id: 'shym-children-hospital',
    name: 'Городская детская клиническая больница г. Шымкент',
    shortName: 'City Children Hospital',
    lat: 42.3179,
    lng: 69.5967,
    category: 'urgent',
    tags: ['urgent', 'pediatric', 'neurology', 'headache', 'dizzy', 'fever', 'pain', 'general'],
    bestPractice: 'Pediatric hospital: emergency department, neurology & specialists',
    address: 'Шымкент, ул. Желтоксан, 19',
    phone: '103 / +7 (7252) 53-68-42',
  },
  {
    id: 'shym-asyl-miras',
    name: 'Центр поддержки детей «Асыл Мирас» (Шымкент)',
    shortName: 'Asyl Miras Center',
    lat: 42.3341,
    lng: 69.5784,
    category: 'developmental',
    tags: ['autism', 'speech', 'sensory', 'anxiety', 'overload', 'behavior', 'communication'],
    bestPractice: 'developmental, speech, sensory regulation & family support programs',
    address: 'Шымкент, пр. Тауке хана',
    phone: '+7 (7252) 21-40-15',
  },
  {
    id: 'shym-eye-center',
    name: 'Офтальмологический центр г. Шымкент (Eye Care)',
    shortName: 'Shymkent Eye Center',
    lat: 42.3212,
    lng: 69.5835,
    category: 'eye',
    tags: ['eye', 'vision', 'strain', 'headache', 'blur', 'fatigue'],
    bestPractice: 'Pediatric & adult ophthalmology, binocular vision, eye strain & neuro-ophthalmology',
    address: 'Шымкент, ул. Байтурсынова',
    phone: '+7 (7252) 53-19-00',
  },
  {
    id: 'shym-pmpk',
    name: 'КППК / ПМПК г. Шымкент (Inclusive Specialist Center)',
    shortName: 'PMPK Specialist Hub',
    lat: 42.3302,
    lng: 69.6121,
    category: 'specialist',
    tags: ['speech', 'defectology', 'learning', 'motor', 'sensory', 'rehab', 'cp'],
    bestPractice: 'Defectologists, psychologists, speech therapists & inclusive educational care plans',
    address: 'Шымкент, пр. Республики',
    phone: '+7 (7252) 56-34-80',
  },
]);

const RED_FLAG_PATTERNS = [
  /\b(can'?t breathe|cannot breathe|trouble breathing|shortness of breath|choking|chest pain|seizure|convulsion|fainted|unconscious|passed out|severe bleeding|stroke|suicid|allergic reaction|swollen throat)\b/i,
  /(не могу дышать|трудно дышать|задыхаюсь|боль в груди|судорог|приступ эпилеп|потеря сознания|упал в обморок|сильное кровотечение|инсульт|отек квинке|отекает горло)/i,
  /(дем ала алмай|тыныс тарыл|кеудем ауыр|талма|есінен тан|қан кет|инсульт)/i,
];

export function detectRedFlags(text = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  return RED_FLAG_PATTERNS.some((re) => re.test(s));
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Extracts strictly non-diagnostic on-device visual wellness cues from MediaPipe 478 landmarks
 * and 52 ARKit blendshapes. Zero face photos are ever captured or transmitted.
 */
export function extractBiometricWellnessCues(landmarks, blendCategories = null, aspect = 16 / 9) {
  if (!Array.isArray(landmarks) || landmarks.length < 455) return null;

  const scores = {};
  if (Array.isArray(blendCategories)) {
    for (const c of blendCategories) {
      if (c?.categoryName) scores[c.categoryName] = Number(c.score) || 0;
    }
  }

  const earInfo = computeEyeAspectRatio(landmarks, aspect);
  const ear = earInfo ? earInfo.ear : 0.28;

  // 1. Eye Strain / Fatigue cue (0..100): combines squint, droopy lid aperture & blink heaviness
  const squint = ((scores.eyeSquintLeft || 0) + (scores.eyeSquintRight || 0)) / 2;
  const blinkAvg = ((scores.eyeBlinkLeft || 0) + (scores.eyeBlinkRight || 0)) / 2;
  const droop = Math.max(0, Math.min(1, (0.26 - ear) / 0.14));
  const eyeStrain = Math.round(Math.min(100, Math.max(0, (squint * 0.55 + droop * 0.35 + blinkAvg * 0.25) * 100)));

  // 2. Facial Tension cue (0..100): brow furrow + mouth press + frown
  const browDown = ((scores.browDownLeft || 0) + (scores.browDownRight || 0)) / 2;
  const mouthPress = ((scores.mouthPressLeft || 0) + (scores.mouthPressRight || 0)) / 2;
  const mouthFrown = ((scores.mouthFrownLeft || 0) + (scores.mouthFrownRight || 0)) / 2;
  const facialTension = Math.round(
    Math.min(100, Math.max(0, (browDown * 0.5 + mouthPress * 0.3 + mouthFrown * 0.35) * 120))
  );

  // 3. Head Posture Tilt (degrees) from outer eye corners (33 & 263)
  const outerR = landmarks[33];
  const outerL = landmarks[263];
  let tiltDeg = 0;
  if (outerR && outerL) {
    const dx = (outerL.x - outerR.x) * aspect;
    const dy = outerL.y - outerR.y;
    tiltDeg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
  }
  const absTilt = Math.abs(tiltDeg);
  const postureScore = Math.round(Math.max(0, Math.min(100, 100 - Math.max(0, absTilt - 4) * 4.5)));

  const levelLabel = (v) => (v >= 58 ? 'Elevated' : v >= 28 ? 'Mild' : 'Calm');
  const postureLabel = absTilt >= 14 ? `Tilted (${tiltDeg}°)` : absTilt >= 7 ? `Slight tilt (${tiltDeg}°)` : 'Balanced';

  return {
    eyeStrain,
    eyeStrainLabel: levelLabel(eyeStrain),
    facialTension,
    facialTensionLabel: levelLabel(facialTension),
    tiltDeg,
    postureScore,
    postureLabel,
    ear: Number(ear.toFixed(3)),
    timestamp: Date.now(),
  };
}

/**
 * Averages a burst of biometric cue samples (e.g., 3-second local scan) for a calm, stable reading.
 */
export function summarizeBiometricSamples(samples = []) {
  if (!Array.isArray(samples) || samples.length === 0) return null;
  const avg = (fn) => Math.round(samples.reduce((sum, s) => sum + fn(s), 0) / samples.length);
  const eyeStrain = avg((s) => s.eyeStrain || 0);
  const facialTension = avg((s) => s.facialTension || 0);
  const tiltDeg = avg((s) => s.tiltDeg || 0);
  const postureScore = avg((s) => s.postureScore || 80);

  // Measure head motion stability across samples (higher = steadier)
  const tilts = samples.map((s) => s.tiltDeg || 0);
  const tiltSpread = Math.max(...tilts) - Math.min(...tilts);
  const steadiness = Math.round(Math.max(15, Math.min(100, 100 - tiltSpread * 4)));

  const levelLabel = (v) => (v >= 58 ? 'Elevated' : v >= 28 ? 'Mild' : 'Calm');
  const absTilt = Math.abs(tiltDeg);

  return {
    sampleCount: samples.length,
    eyeStrain,
    eyeStrainLabel: levelLabel(eyeStrain),
    facialTension,
    facialTensionLabel: levelLabel(facialTension),
    tiltDeg,
    postureScore,
    postureLabel: absTilt >= 14 ? `Tilted (${tiltDeg}°)` : absTilt >= 7 ? `Slight tilt (${tiltDeg}°)` : 'Balanced',
    steadiness,
    steadinessLabel: steadiness >= 75 ? 'Steady' : steadiness >= 45 ? 'Mild motion' : 'Noticeable motion',
  };
}

function inferTagsFromNeed(text = '') {
  const s = String(text || '').toLowerCase();
  const tags = new Set();
  if (/(eye|vision|blur|squint|глаз|зрен|көз)/.test(s)) tags.add('eye');
  if (/(headache|migraine|dizzy|голова|головн|круж|бас ауыр)/.test(s)) {
    tags.add('neurology');
    tags.add('headache');
  }
  if (/(cp|дцп|cerebral|tremor|spastic|motor|muscle|мышц|тремор|спазм|қол|қозғал)/.test(s)) {
    tags.add('rehab');
    tags.add('neurology');
    tags.add('cp');
    tags.add('motor');
  }
  if (/(speech|talk|речь|логопед|сөйле)/.test(s)) {
    tags.add('speech');
    tags.add('defectology');
  }
  if (/(anx|stress|overload|autism|аутизм|тревог|сенсор|устал|шарша)/.test(s)) {
    tags.add('sensory');
    tags.add('autism');
    tags.add('anxiety');
  }
  if (detectRedFlags(s) || /(urgent|emergency|fever|высокая темп|скор|жедел)/.test(s)) {
    tags.add('urgent');
  }
  if (tags.size === 0) {
    tags.add('rehab');
    tags.add('pediatric');
  }
  return [...tags];
}

/**
 * Fetches real nearby medical / rehabilitation centers from OpenStreetMap Overpass API
 * and merges them with the curated (unverified) local centers, ranked by relevance + distance.
 */
export async function findBestCareCenters({ lat, lng, queryText = '', urgent = false } = {}) {
  const userLat = Number.isFinite(lat) ? lat : DEFAULT_LOCATION.lat;
  const userLng = Number.isFinite(lng) ? lng : DEFAULT_LOCATION.lng;
  const desiredTags = inferTagsFromNeed(queryText);

  const candidates = [];

  // 1. Include curated regional centers if within 80 km of user (e.g., Shymkent & Turkistan region)
  for (const c of CURATED_CARE_CENTERS) {
    const dist = haversineKm(userLat, userLng, c.lat, c.lng);
    if (dist <= 80) {
      candidates.push({ ...c, distanceKm: dist, source: 'curated' });
    }
  }

  // 2. Live OpenStreetMap Overpass query for real nearby hospitals, clinics & rehab centers (anywhere in world!)
  try {
    const radiusM = 6000;
    const overpassQuery = `[out:json][timeout:6];(node["amenity"~"hospital|clinic|doctors"](around:${radiusM},${userLat},${userLng});way["amenity"~"hospital|clinic|doctors"](around:${radiusM},${userLat},${userLng});node["healthcare"~"rehabilitation|clinic|hospital|physiotherapist|speech_therapist"](around:${radiusM},${userLat},${userLng}););out center 18;`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: `data=${encodeURIComponent(overpassQuery)}`,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const json = await res.json();
      const elements = Array.isArray(json?.elements) ? json.elements : [];
      for (const el of elements) {
        const name = el.tags?.name || el.tags?.['name:ru'] || el.tags?.['name:en'];
        const eLat = el.lat ?? el.center?.lat;
        const eLng = el.lon ?? el.center?.lon;
        if (!name || !Number.isFinite(eLat) || !Number.isFinite(eLng)) continue;
        // Skip duplicates already close to a curated center with same name
        if (candidates.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
        const dist = haversineKm(userLat, userLng, eLat, eLng);
        const rawSpec = `${name} ${el.tags?.healthcare || ''} ${el.tags?.['healthcare:speciality'] || ''} ${el.tags?.amenity || ''}`;
        const inferredTags = inferTagsFromNeed(rawSpec);
        if (el.tags?.amenity === 'hospital') inferredTags.push('urgent', 'pediatric');
        candidates.push({
          id: `osm-${el.id}`,
          name,
          shortName: name.slice(0, 26),
          lat: eLat,
          lng: eLng,
          category: el.tags?.amenity === 'hospital' ? 'urgent' : 'clinic',
          tags: [...new Set(inferredTags)],
          bestPractice:
            el.tags?.['healthcare:speciality'] ||
            (el.tags?.amenity === 'hospital'
              ? 'Hospital emergency & specialist consultations'
              : 'Local clinic & outpatient medical support'),
          address:
            [el.tags?.['addr:street'], el.tags?.['addr:housenumber']].filter(Boolean).join(', ') ||
            'Nearby medical center',
          phone: el.tags?.phone || el.tags?.['contact:phone'] || '',
          distanceKm: dist,
          source: 'osm',
        });
      }
    }
  } catch {
    // Graceful offline / timeout fallback to curated centers
  }

  // Score by specialization match + proximity + small bonus for curated local entries
  const scored = candidates.map((c) => {
    const tagMatches = c.tags.filter((t) => desiredTags.includes(t)).length;
    const urgentBoost = urgent && c.tags.includes('urgent') ? 4 : 0;
    const curatedBoost = c.source === 'curated' ? 1.8 : 0;
    const distPenalty = Math.min(8, c.distanceKm * 0.35);
    const matchScore = tagMatches * 2.4 + urgentBoost + curatedBoost - distPenalty;
    return { ...c, matchScore };
  });

  scored.sort((a, b) => b.matchScore - a.matchScore);
  return scored.slice(0, 6);
}

export function buildGoogleMapsDirectionsUrl(center, userLoc = null) {
  if (!center) return 'https://www.google.com/maps/search/medical+rehabilitation+center';
  const dest = `${center.lat},${center.lng}`;
  if (userLoc && Number.isFinite(userLoc.lat) && Number.isFinite(userLoc.lng) && !userLoc.isDefault) {
    return `https://www.google.com/maps/dir/?api=1&origin=${userLoc.lat},${userLoc.lng}&destination=${dest}&travelmode=driving`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${center.name} ${center.lat},${center.lng}`)}`;
}

export function buildGoogleMapsSearchUrl(searchQuery, userLoc = null) {
  const q = String(searchQuery || 'pediatric rehabilitation specialist clinic').trim();
  if (userLoc && Number.isFinite(userLoc.lat) && Number.isFinite(userLoc.lng)) {
    return `https://www.google.com/maps/search/${encodeURIComponent(q)}/@${userLoc.lat},${userLoc.lng},13z`;
  }
  return `https://www.google.com/maps/search/${encodeURIComponent(q)}`;
}

/**
 * Deterministic offline care guidance (runs immediately if Gemini API key isn't configured or offline).
 */
export function buildOfflineCarePlan({ feeling = '', knownCondition = '', biometrics = null, lang = 'en-US' } = {}) {
  const combined = `${feeling} ${knownCondition}`.trim();
  const isRedFlag = detectRedFlags(combined);
  const isRu = lang.startsWith('ru');
  const isKk = lang.startsWith('kk');

  if (isRedFlag) {
    return {
      source: 'offline',
      urgency: 'urgent_103',
      title: isRu
        ? 'Срочно свяжитесь с врачом или скорой (103 / 112)'
        : isKk
          ? 'Жедел дәрігерге немесе 103 / 112 нөміріне хабарласыңыз'
          : 'Seek Urgent Medical Help (Call 103 / 112)',
      whatMayBeHappening: isRu
        ? 'Указанные симптомы требуют немедленной очной оценки врача. Qoldau не ставит диагноз — пожалуйста, сразу обратитесь за экстренной помощью.'
        : isKk
          ? 'Көрсетілген белгілер дәрігердің жедел қарауын қажет етеді. Qoldau диагноз қоймайды — дереу жедел жәрдем шақырыңыз.'
          : 'These symptoms need immediate in-person evaluation by a doctor. Qoldau cannot diagnose — please contact emergency care right away.',
      gentleStepsNow: isRu
        ? [
            'Позовите родителя, опекуна или взрослого рядом',
            'Позвоните в скорую помощь 103 или 112',
            'Сядьте или лягте удобно, не оставайтесь в одиночестве',
          ]
        : isKk
          ? [
              'Жаныңыздағы ата-ананы немесе ересекті шақырыңыз',
              '103 немесе 112 жедел жәрдеміне қоңырау шалыңыз',
              'Ыңғайлы отырыңыз немесе жатыңыз, жалғыз қалмаңыз',
            ]
          : [
              'Alert a parent, caregiver, or adult nearby immediately',
              'Call emergency services (103 / 112)',
              'Sit or lie down safely and stay with someone',
            ],
      specialistType: isRu
        ? 'Экстренная педиатрическая помощь / приёмный покой'
        : isKk
          ? 'Жедел балалар көмегі'
          : 'Emergency Pediatric / Urgent Care Hospital',
      questionsForDoctor: isRu
        ? ['Когда именно начались симптомы и как быстро они менялись?', 'Какие лекарства или нагрузки были сегодня?']
        : isKk
          ? [
              'Белгілер қашан басталды және қаншалықты тез өзгерді?',
              'Бүгін қандай дәрі қабылданды немесе қандай жүктеме болды?',
            ]
          : [
              'When did these symptoms start and how quickly did they change?',
              'What medications or activities happened earlier today?',
            ],
      mapSearchQuery: 'emergency children hospital clinic',
    };
  }

  const eyeHigh = (biometrics?.eyeStrain || 0) >= 45 || /(eye|blur|squint|глаз|зрен|көз)/i.test(combined);
  const tensionHigh =
    (biometrics?.facialTension || 0) >= 45 || /(tension|headache|stress|anx|голов|напряж|тревог|бас)/i.test(combined);
  const motorNeed = /(cp|дцп|tremor|muscle|spasm|тремор|мышц|спазм|қол)/i.test(combined);

  const cuesNote = biometrics
    ? isRu
      ? `Примерные признаки с камеры (не измерение): прищур/моргание ${biometrics.eyeStrain}%, напряжение лица ${biometrics.facialTension}%.`
      : isKk
        ? `Камерадан алынған шамамен белгілер (өлшем емес): көзді қысу/жыпылықтау ${biometrics.eyeStrain}%, бет кернеуі ${biometrics.facialTension}%.`
        : `Rough camera cues (not a measurement): squint/blink ${biometrics.eyeStrain}% (${biometrics.eyeStrainLabel}), frown/tension ${biometrics.facialTension}% (${biometrics.facialTensionLabel}), Posture ${biometrics.postureLabel}.`
    : isRu
      ? 'Камера ещё не сканировала — советы основаны на вашем описании.'
      : isKk
        ? 'Камера әлі сканерлеген жоқ — кеңестер сіздің сипаттамаңызға негізделген.'
        : 'No camera cues scanned yet — guidance is based on what you wrote.';

  if (isRu) {
    return {
      source: 'offline',
      urgency: 'consult_soon',
      title: eyeHigh
        ? 'Возможна зрительная усталость и перегрузка'
        : motorNeed
          ? 'Поддержка при мышечном напряжении и утомлении'
          : 'План мягкой поддержки и выбора специалиста',
      whatMayBeHappening: `Это не медицинский диагноз. По описанию${knownCondition ? ` и профилю («${knownCondition}»)` : ''} состояние часто связано с утомлением глаз, мышечным напряжением или сенсорной перегрузкой. (${cuesNote})`,
      gentleStepsNow: [
        'Сделайте паузу от экрана на 5–10 минут (правило 20-20-20: посмотрите вдаль на 20 секунд)',
        'Выпейте немного чистой воды и расслабьте плечи и шею',
        'Приглушите яркость экрана или переключите Qoldau в мягкий режим ☀ / ☾',
        'Если дискомфорт сохраняется, запишитесь к профильному специалисту ниже',
      ],
      specialistType: eyeHigh
        ? 'Детский офтальмолог и невролог'
        : motorNeed
          ? 'Детский невролог и центр реабилитации (ЛФК / эрготерапия)'
          : 'Педиатр, детский невролог или реабилитационный центр',
      questionsForDoctor: [
        'Какие безопасные перерывы и эргономика работы за компьютером подходят именно нам?',
        'Нужна ли корректировка режима нагрузок или дополнительное обследование?',
      ],
      mapSearchQuery: eyeHigh
        ? 'офтальмологический центр детский'
        : motorNeed
          ? 'детский реабилитационный центр невролог'
          : 'детская клиника невролог реабилитация',
    };
  }

  if (isKk) {
    return {
      source: 'offline',
      urgency: 'consult_soon',
      title: eyeHigh
        ? 'Көзге экраннан үзіліс қажет болуы мүмкін'
        : motorNeed
          ? 'Бұлшықет кернеуі мен шаршау кезіндегі қолдау'
          : 'Жұмсақ қолдау және маман таңдау жоспары',
      whatMayBeHappening: `Бұл медициналық диагноз емес. Сипаттамаңыз бойынша${knownCondition ? ` және профильге қарай («${knownCondition}»)` : ''} мұндай жағдай көбіне көздің шаршауымен, бұлшықет кернеуімен немесе сенсорлық жүктемемен байланысты. (${cuesNote})`,
      gentleStepsNow: [
        'Экраннан 5–10 минут үзіліс жасаңыз (20-20-20 ережесі: 20 секунд алысқа қараңыз)',
        'Аздап таза су ішіп, иық пен мойынды босаңсытыңыз',
        'Экран жарықтығын азайтыңыз немесе Qoldau-ды жұмсақ ☀ / ☾ режиміне ауыстырыңыз',
        'Жайсыздық сақталса, төмендегі маманға жазылыңыз',
      ],
      specialistType: eyeHigh
        ? 'Балалар офтальмологы және невролог'
        : motorNeed
          ? 'Балалар неврологы және оңалту орталығы (ЕДШ / эрготерапия)'
          : 'Педиатр, балалар неврологы немесе оңалту орталығы',
      questionsForDoctor: [
        'Компьютермен жұмыс істегенде бізге қандай қауіпсіз үзілістер мен эргономика сәйкес келеді?',
        'Жүктеме режимін өзгерту немесе қосымша тексеру қажет пе?',
      ],
      mapSearchQuery: eyeHigh
        ? 'офтальмологический центр детский'
        : motorNeed
          ? 'детский реабилитационный центр невролог'
          : 'детская клиника невролог реабилитация',
    };
  }

  return {
    source: 'offline',
    urgency: tensionHigh || eyeHigh ? 'consult_soon' : 'calm',
    title: eyeHigh
      ? 'Your Eyes May Need a Screen Break'
      : motorNeed
        ? 'Motor Comfort & Specialist Support Plan'
        : 'Calm Wellness & Care Navigation Plan',
    whatMayBeHappening: `Not a medical diagnosis. Based on how you feel${knownCondition ? ` and your support profile (${knownCondition})` : ''}, common non-urgent factors include visual fatigue, neck/facial muscle tension, hydration, or sensory overload. ${cuesNote}`,
    gentleStepsNow: [
      'Take a 5–10 minute screen break (20-20-20 rule: look at something far away for 20 seconds)',
      'Drink a glass of water and gently drop your shoulders to release neck/jaw tension',
      'Adjust room glare or toggle Qoldau Light/Dark mode (☀ / ☾) for gentler viewing',
      'Share these notes with a parent or licensed specialist if discomfort continues',
    ],
    specialistType: eyeHigh
      ? 'Ophthalmologist / Neuro-Ophthalmologist'
      : motorNeed
        ? 'Pediatric Neurologist & Rehabilitation Center'
        : 'Pediatrician / Multidisciplinary Care Center',
    questionsForDoctor: [
      'What daily screen break intervals and ergonomic posture work best for this profile?',
      'Which specialist follow-up or adaptive therapy would be most helpful?',
    ],
    mapSearchQuery: eyeHigh
      ? 'ophthalmology eye clinic'
      : motorNeed
        ? 'pediatric rehabilitation center neurologist'
        : 'pediatric clinic rehabilitation center',
  };
}

/**
 * Calls Google Gemini (via existing GeminiBrain key & auto-fallback) with ONLY anonymous text +
 * numeric biometric comfort cues (NEVER face images!), returning a safe non-diagnostic care plan.
 */
export async function analyzeCareWithGemini({
  feeling = '',
  knownCondition = '',
  biometrics = null,
  lang = 'en-US',
  locationLabel = 'Shymkent, Kazakhstan',
  aiBrain = null,
} = {}) {
  const combined = `${feeling} ${knownCondition}`.trim();
  const offlineFallback = buildOfflineCarePlan({ feeling, knownCondition, biometrics, lang });

  if (detectRedFlags(combined)) {
    return offlineFallback;
  }

  if (!aiBrain || !aiBrain.isReady()) {
    return offlineFallback;
  }

  const langName = lang.startsWith('ru') ? 'Russian' : lang.startsWith('kk') ? 'Kazakh' : 'English';

  const systemInstruction = [
    `You are Qoldau Care Navigator, a compassionate, strictly NON-DIAGNOSTIC wellness and care-navigation assistant for children/users with special needs and their parents.`,
    `CRITICAL SAFETY RULES:`,
    `1. NEVER give a definitive medical diagnosis, NEVER prescribe medications or dosages, and NEVER replace a licensed doctor.`,
    `2. Always frame possibilities gently ("could be related to...", "worth checking with a doctor...").`,
    `3. If any serious/red-flag symptom is mentioned, set urgency="urgent_103" and tell them to call 103/112 immediately.`,
    `4. Reply ONLY in ${langName} with ONE valid JSON object (no markdown fences):`,
    `{"urgency":"calm|consult_soon|urgent_103","title":"short title","whatMayBeHappening":"2-3 clear empathetic sentences","gentleStepsNow":["step 1","step 2","step 3"],"specialistType":"best specialist or care center type","questionsForDoctor":["question 1","question 2"],"mapSearchQuery":"short Google Maps search query for the best local care center"}`,
  ].join('\n');

  const userPrompt = [
    `LOCATION: ${locationLabel}`,
    `HOW USER FEELS NOW: ${feeling || '(not specified)'}`,
    `KNOWN CONDITION / SUPPORT PROFILE (self-reported): ${knownCondition || '(none provided)'}`,
    `ON-DEVICE VISUAL COMFORT CUES (numeric only, no image): ${
      biometrics
        ? `Rough camera cues, NOT measurements: squint/blink=${biometrics.eyeStrain}% (${biometrics.eyeStrainLabel}), frown/tension=${biometrics.facialTension}% (${biometrics.facialTensionLabel}), Posture=${biometrics.postureLabel}, Steadiness=${biometrics.steadiness ?? 80}%`
        : 'Not scanned'
    }`,
    `Return the structured JSON care navigation plan.`,
  ].join('\n');

  const key = aiBrain.settings.apiKey;
  const models = [
    aiBrain.settings.model,
    'gemini-flash-lite-latest',
    'gemini-flash-latest',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
  ].filter((m, idx, arr) => m && arr.indexOf(m) === idx);

  for (const model of models) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.25,
            maxOutputTokens: 520,
            responseMimeType: 'application/json',
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429 || res.status === 404) continue;
        break;
      }
      const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') || '';
      const cleaned = rawText
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace === -1 || lastBrace === -1) continue;
      const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      return {
        source: `gemini (${model})`,
        urgency: ['calm', 'consult_soon', 'urgent_103'].includes(parsed.urgency) ? parsed.urgency : 'consult_soon',
        title: String(parsed.title || offlineFallback.title).slice(0, 120),
        whatMayBeHappening: String(parsed.whatMayBeHappening || offlineFallback.whatMayBeHappening).slice(0, 600),
        gentleStepsNow:
          Array.isArray(parsed.gentleStepsNow) && parsed.gentleStepsNow.length
            ? parsed.gentleStepsNow.slice(0, 4).map((s) => String(s).slice(0, 180))
            : offlineFallback.gentleStepsNow,
        specialistType: String(parsed.specialistType || offlineFallback.specialistType).slice(0, 120),
        questionsForDoctor:
          Array.isArray(parsed.questionsForDoctor) && parsed.questionsForDoctor.length
            ? parsed.questionsForDoctor.slice(0, 3).map((q) => String(q).slice(0, 180))
            : offlineFallback.questionsForDoctor,
        mapSearchQuery: String(parsed.mapSearchQuery || offlineFallback.mapSearchQuery).slice(0, 100),
      };
    } catch {
      continue;
    }
  }

  return offlineFallback;
}
