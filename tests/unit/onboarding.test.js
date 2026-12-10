import { expect, test } from 'vitest';
import { ONBOARDING_STEPS, OnboardingFlow } from '../../src/sidepanel/onboarding.js';

const memory = () => {
  const data = {};
  return { data, get: async (k) => ({ [k]: data[k] }), set: async (o) => Object.assign(data, o) };
};

test('walks forward and back through the five steps without overrunning', () => {
  const flow = new OnboardingFlow({ storage: memory() });
  expect(flow.step).toBe('welcome');
  expect(flow.back()).toBe('welcome');
  for (let i = 0; i < 10; i += 1) flow.next();
  expect(flow.step).toBe('done');
  expect(flow.isLast).toBe(true);
  expect(flow.back()).toBe('voice');
  expect(ONBOARDING_STEPS).toHaveLength(5);
});

test('opens automatically only until it is finished or skipped', async () => {
  const storage = memory();
  const flow = new OnboardingFlow({ storage });
  expect(await flow.shouldAutoOpen()).toBe(true);
  await flow.markDone();
  expect(await flow.shouldAutoOpen()).toBe(false);
});

test('a storage failure never blocks the panel with the guide', async () => {
  const flow = new OnboardingFlow({
    storage: {
      get: async () => {
        throw new Error('no storage');
      },
    },
  });
  expect(await flow.shouldAutoOpen()).toBe(false);
});
