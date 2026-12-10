// Qoldau user profiles.
// One laptop in an inclusion classroom is often shared by several children,
// each with their own calibration, sensitivity, dwell time, gestures,
// language and support notes. A profile is a named snapshot of exactly
// those per-person storage keys. The ACTIVE profile's data lives in the
// normal top-level keys (so the rest of the code is unchanged); switching
// saves the live keys into the outgoing profile and restores the incoming one.
// Shared, household-level data (Gemini key, caregiver alerts, safety log)
// is never part of a profile.

export const PROFILES_STORAGE_KEY = 'qoldauProfiles';

export const PROFILE_KEYS = Object.freeze([
  'qoldauAccessibilitySettings',
  'qoldauHeadCalibration',
  'qoldauGazeModel',
  'qoldauPupilBaseline',
  'qoldauHeadSensitivity',
  'qoldauSmoothingAlpha',
  'qoldauTrackingMode',
  'qoldauHybridPrecision',
  'qoldauFlipX',
  'qoldauGestureMode',
  'qoldauDwellEnabled',
  'qoldauDwellMs',
  'qoldauEdgeScrollEnabled',
  'qoldauVoiceLang',
  'qoldauTheme',
  'qoldauLargeText',
  'qoldauCareCondition',
  'qoldauAdaptiveDwell',
  'qoldauUsageStats',
  'qoldauAacBoard',
  'qoldauKeyboardAuto',
]);

const DEFAULT_ID = 'default';
const MAX_NAME = 40;

function cleanName(name, fallback) {
  const text = String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME);
  return text || fallback;
}

function newId() {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createProfileStore({ storage = globalThis.chrome?.storage?.local } = {}) {
  async function readState() {
    const stored = await storage.get(PROFILES_STORAGE_KEY);
    const state = stored?.[PROFILES_STORAGE_KEY];
    if (state && state.profiles && state.profiles[state.activeId]) return state;
    return {
      activeId: DEFAULT_ID,
      profiles: { [DEFAULT_ID]: { name: 'Default', snapshot: {}, createdAt: Date.now() } },
    };
  }

  async function writeState(state) {
    await storage.set({ [PROFILES_STORAGE_KEY]: state });
  }

  async function captureLive() {
    const live = await storage.get([...PROFILE_KEYS]);
    const snapshot = {};
    for (const key of PROFILE_KEYS) if (live?.[key] !== undefined) snapshot[key] = live[key];
    return snapshot;
  }

  async function list() {
    const state = await readState();
    return {
      activeId: state.activeId,
      profiles: Object.entries(state.profiles)
        .map(([id, p]) => ({ id, name: p.name, createdAt: p.createdAt || 0 }))
        .sort((a, b) => a.createdAt - b.createdAt),
    };
  }

  /** Creates an empty profile (factory defaults) and returns its id. Does not switch. */
  async function create(name) {
    const state = await readState();
    const id = newId();
    const count = Object.keys(state.profiles).length + 1;
    state.profiles[id] = { name: cleanName(name, `Profile ${count}`), snapshot: {}, createdAt: Date.now() };
    await writeState(state);
    return id;
  }

  async function rename(id, name) {
    const state = await readState();
    if (!state.profiles[id]) return false;
    state.profiles[id].name = cleanName(name, state.profiles[id].name);
    await writeState(state);
    return true;
  }

  /** Saves the live settings into the active profile and loads `id`'s settings. */
  async function switchTo(id) {
    const state = await readState();
    if (!state.profiles[id]) throw new Error('Unknown profile');
    if (id === state.activeId) return false;
    state.profiles[state.activeId].snapshot = await captureLive();
    const incoming = state.profiles[id].snapshot || {};
    await storage.remove([...PROFILE_KEYS]);
    if (Object.keys(incoming).length) await storage.set(incoming);
    state.activeId = id;
    await writeState(state);
    return true;
  }

  /** Deletes a profile. The active profile must be switched away from first. */
  async function remove(id) {
    const state = await readState();
    if (!state.profiles[id] || id === state.activeId) return false;
    if (Object.keys(state.profiles).length <= 1) return false;
    delete state.profiles[id];
    await writeState(state);
    return true;
  }

  return { list, create, rename, switchTo, remove };
}
