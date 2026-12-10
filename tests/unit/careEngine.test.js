import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CURATED_CARE_CENTERS,
  DEFAULT_LOCATION,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsSearchUrl,
  buildOfflineCarePlan,
  detectRedFlags,
  findBestCareCenters,
  haversineKm,
  summarizeBiometricSamples,
} from '../../src/sidepanel/careEngine.js';

afterEach(() => vi.unstubAllGlobals());

describe('care engine', () => {
  it('detects red-flag phrases in all three languages', () => {
    expect(detectRedFlags('he cannot breathe')).toBe(true);
    expect(detectRedFlags('у ребёнка судороги')).toBe(true);
    expect(detectRedFlags('дем ала алмай жатыр')).toBe(true);
    expect(detectRedFlags('my eyes are a bit tired')).toBe(false);
    expect(detectRedFlags('')).toBe(false);
  });

  it('measures distance on the globe', () => {
    expect(haversineKm(0, 0, 0, 0)).toBe(0);
    // Shymkent -> Almaty is roughly 690 km in a straight line.
    expect(haversineKm(42.3417, 69.5901, 43.2389, 76.8897)).toBeGreaterThan(560);
    expect(haversineKm(42.3417, 69.5901, 43.2389, 76.8897)).toBeLessThan(620);
  });

  it('summarizes camera comfort cues with steadiness', () => {
    expect(summarizeBiometricSamples([])).toBeNull();
    const s = summarizeBiometricSamples([
      { eyeStrain: 60, facialTension: 10, tiltDeg: 2, postureScore: 90 },
      { eyeStrain: 70, facialTension: 30, tiltDeg: 4, postureScore: 80 },
    ]);
    expect(s).toMatchObject({ sampleCount: 2, eyeStrain: 65, eyeStrainLabel: 'Elevated', facialTensionLabel: 'Calm' });
    expect(s.steadinessLabel).toBe('Steady');
  });

  it('falls back to the curated Shymkent list when the map service is offline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('offline')))
    );
    const res = await findBestCareCenters({ queryText: 'ДЦП, тремор' });
    expect(res.length).toBeGreaterThan(0);
    expect(res.every((c) => c.source === 'curated')).toBe(true);
    expect(res[0].tags).toContain('cp');
    const far = await findBestCareCenters({ lat: 51.1, lng: 71.4 }); // Astana: no curated centers nearby
    expect(far).toEqual([]);
  });

  it('merges live OpenStreetMap results and ranks urgent hospitals first when urgent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          elements: [
            { id: 1, lat: 42.342, lon: 69.591, tags: { name: 'City Hospital', amenity: 'hospital' } },
            { id: 2, lat: 42.35, lon: 69.6, tags: { amenity: 'clinic' } }, // no name: skipped
          ],
        }),
      }))
    );
    const res = await findBestCareCenters({ ...DEFAULT_LOCATION, queryText: 'high fever', urgent: true });
    const live = res.find((c) => c.name === 'City Hospital');
    expect(live).toMatchObject({ source: 'osm', category: 'urgent' });
    expect(live.tags).toContain('urgent');
    expect(res.some((c) => c.id === 'osm-2')).toBe(false);
    // Urgent places come before non-urgent ones.
    const firstNonUrgent = res.findIndex((c) => !c.tags.includes('urgent'));
    expect(firstNonUrgent === -1 || res.indexOf(live) < firstNonUrgent).toBe(true);
    expect(res.length).toBeLessThanOrEqual(6);
  });

  it('builds map links', () => {
    const c = CURATED_CARE_CENTERS[0];
    expect(buildGoogleMapsDirectionsUrl(null)).toContain('/maps/search/');
    expect(buildGoogleMapsDirectionsUrl(c, { lat: 1, lng: 2 })).toContain('origin=1,2');
    expect(buildGoogleMapsDirectionsUrl(c, DEFAULT_LOCATION)).toContain('query=');
    expect(buildGoogleMapsSearchUrl('eye clinic', { lat: 1, lng: 2 })).toBe(
      'https://www.google.com/maps/search/eye%20clinic/@1,2,13z'
    );
  });

  it.each(['en-US', 'ru-RU', 'kk-KZ'])('gives an urgent plan for red flags (%s)', (lang) => {
    const plan = buildOfflineCarePlan({ feeling: 'cannot breathe / не могу дышать / дем ала алмай', lang });
    expect(plan.urgency).toBe('urgent_103');
    expect(plan.title).toMatch(/103/);
  });

  it('answers in Kazakh for Kazakh users (was English before)', () => {
    const plan = buildOfflineCarePlan({ feeling: 'көз шаршады', lang: 'kk-KZ' });
    expect(plan.title).toBe('Көзге экраннан үзіліс қажет болуы мүмкін');
    expect(plan.whatMayBeHappening).toMatch(/^Бұл медициналық диагноз емес/);
    expect(plan.questionsForDoctor[0]).toMatch(/[әіңғүұқөһ]/);
    const ru = buildOfflineCarePlan({
      feeling: 'тремор',
      lang: 'ru-RU',
      biometrics: { eyeStrain: 10, facialTension: 5 },
    });
    expect(ru.whatMayBeHappening).toContain('Примерные признаки с камеры');
    expect(ru.whatMayBeHappening).not.toMatch(/Rough camera/);
  });
});
