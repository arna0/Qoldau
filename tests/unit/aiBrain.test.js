import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  GeminiBrain,
  buildSystemInstruction,
  buildUserPrompt,
  extractCandidateJson,
  normalizeUrl,
  sanitizeAiCommand,
} from '../../src/sidepanel/aiBrain.js';

await test('buildSystemInstruction localizes reply language for EN, RU, and KK', () => {
  assert.ok(buildSystemInstruction('en-US').includes('English'));
  assert.ok(buildSystemInstruction('ru-RU').includes('Russian'));
  assert.ok(buildSystemInstruction('kk-KZ').includes('Kazakh'));
});

await test('buildUserPrompt includes page title, numbered elements, text excerpt, and recent history', () => {
  const prompt = buildUserPrompt({
    transcript: 'Press the play button',
    page: {
      title: 'Demo Page',
      url: 'https://example.com',
      numbersVisible: false,
      items: [{ n: 1, tag: 'button', label: 'Play Video', isInput: false }],
      headCursor: { active: true, x: 250, y: 180, snapped: true, targetLabel: 'Play Video' },
      text: 'Welcome to the accessibility demo.',
    },
    history: [
      { role: 'user', text: 'Hi' },
      { role: 'assistant', text: 'Hello!' },
    ],
  });
  assert.ok(prompt.includes('Demo Page'));
  assert.ok(prompt.includes('HEAD MOUSE CURSOR: pointing at @(250,180) (locked on a control)'));
  assert.ok(prompt.includes('CURSOR TARGET LABEL: "Play Video"'));
  // Page-derived content must sit inside the untrusted block, the user's words outside it.
  const open = prompt.indexOf('<untrusted_page_content');
  const close = prompt.indexOf('</untrusted_page_content>');
  assert.ok(open >= 0 && close > open);
  assert.ok(
    prompt.indexOf('Welcome to the accessibility demo.') > open &&
      prompt.indexOf('Welcome to the accessibility demo.') < close
  );
  assert.ok(prompt.indexOf('USER SAID: "Press the play button"') > close);
  assert.ok(prompt.includes('[1] button "Play Video"'));
  assert.ok(prompt.includes('Welcome to the accessibility demo.'));
  assert.ok(prompt.includes('Mila: Hello!'));
});

await test('normalizeUrl accepts https/bare domains and blocks javascript: or invalid URLs', () => {
  assert.equal(normalizeUrl('youtube.com/results?search_query=cats'), 'https://youtube.com/results?search_query=cats');
  assert.equal(normalizeUrl('https://wikipedia.org'), 'https://wikipedia.org/');
  assert.equal(normalizeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUrl('chrome://settings'), null);
  assert.equal(normalizeUrl('not a url'), null);
});

await test('extractCandidateJson parses clean JSON and markdown-fenced JSON', () => {
  const clean = extractCandidateJson({
    candidates: [
      { content: { parts: [{ text: '{"action":"SCROLL","direction":"down","reply":"Scrolling down."}' }] } },
    ],
  });
  assert.equal(clean.action, 'SCROLL');

  const fenced = extractCandidateJson({
    candidates: [{ content: { parts: [{ text: '```json\n{"action":"ANSWER","reply":"This is Wikipedia."}\n```' }] } }],
  });
  assert.equal(fenced.action, 'ANSWER');
  assert.equal(fenced.reply, 'This is Wikipedia.');
});

await test('sanitizeAiCommand validates element bounds and downgrades invalid element to AI_ANSWER', () => {
  const items = [
    { n: 1, label: 'Play Video' },
    { n: 2, label: 'Search' },
  ];
  const valid = sanitizeAiCommand(
    { action: 'CLICK_ELEMENT', element: 1, reply: 'Clicking Play Video now.' },
    { transcript: 'play', items }
  );
  assert.equal(valid.type, 'CLICK_ELEMENT');
  assert.equal(valid.number, 1);
  assert.equal(valid.label, 'Play Video');
  assert.equal(valid.viaAI, true);

  const outOfRange = sanitizeAiCommand(
    { action: 'CLICK_ELEMENT', element: 99, reply: 'I could not find that button.' },
    { transcript: 'click 99', items }
  );
  assert.equal(outOfRange.type, 'AI_ANSWER');
  assert.equal(outOfRange.reply, 'I could not find that button.');

  const validPoint = sanitizeAiCommand(
    { action: 'CLICK_POINT', x: 512, y: 340, reply: 'Clicking the purple button on screen.' },
    { transcript: 'click purple button', items }
  );
  assert.equal(validPoint.type, 'CLICK_POINT');
  assert.equal(validPoint.x, 512);
  assert.equal(validPoint.y, 340);

  const badPoint = sanitizeAiCommand(
    { action: 'CLICK_POINT', x: 1500, y: -10, reply: 'Could not locate that spot.' },
    { transcript: 'click', items }
  );
  assert.equal(badPoint.type, 'AI_ANSWER');

  const cursorCmd = sanitizeAiCommand(
    { action: 'CLICK_CURSOR', reply: 'Clicking what you are pointing at.' },
    { transcript: 'click that', items }
  );
  assert.equal(cursorCmd.type, 'TRIGGER_MAGNET_CLICK');
});

await test('GeminiBrain.interpret calls Gemini generateContent with x-goog-api-key and tracks history', async () => {
  const calls = [];
  const brain = new GeminiBrain({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      action: 'OPEN_URL',
                      url: 'https://www.youtube.com/results?search_query=music',
                      reply: 'Opening music search on YouTube.',
                    }),
                  },
                ],
              },
            },
          ],
        }),
      };
    },
  });

  brain.setSettings({ enabled: true, apiKey: 'AIzaFakeTestKey12345', model: 'gemini-flash-lite-latest' });
  assert.equal(brain.isReady(), true);

  const cmd = await brain.interpret('Search music on YouTube', { lang: 'en-US' });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes('/models/gemini-flash-lite-latest:generateContent'));
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'AIzaFakeTestKey12345');
  assert.equal(cmd.type, 'OPEN_URL');
  assert.equal(cmd.url, 'https://www.youtube.com/results?search_query=music');
  assert.equal(cmd.reply, 'Opening music search on YouTube.');
  assert.equal(brain.history.length, 2);
});

await test('GeminiBrain.test returns friendly error on API rejection', async () => {
  const brain = new GeminiBrain({
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'API key not valid.' } }),
    }),
  });
  brain.setSettings({ enabled: true, apiKey: 'AIzaInvalidKey999' });
  const res = await brain.test('en-US');
  assert.equal(res.ok, false);
  assert.ok(res.error.includes('API key not valid'));
});

await test('GeminiBrain.interpret sends live screenshot inlineData & auto-falls back on 429', async () => {
  const calls = [];
  const brain = new GeminiBrain({
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      if (calls.length === 1) {
        return { ok: false, status: 429, json: async () => ({ error: { message: 'Rate limited' } }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      action: 'CLICK_POINT',
                      x: 420,
                      y: 310,
                      reply: 'Clicking the icon I see in the screenshot.',
                    }),
                  },
                ],
              },
            },
          ],
        }),
      };
    },
  });

  brain.setSettings({ enabled: true, apiKey: 'AIzaVisionKey12345', visionEnabled: true });
  const cmd = await brain.interpret('Click the icon', {
    lang: 'en-US',
    screenshot: { mimeType: 'image/jpeg', data: 'ZmFrZWpwZWc=' },
  });
  assert.equal(calls.length, 2, 'Should fall back to next model on 429');
  const parts = calls[1].body.contents[0].parts;
  assert.equal(parts[0].inlineData.mimeType, 'image/jpeg');
  assert.equal(parts[0].inlineData.data, 'ZmFrZWpwZWc=');
  assert.equal(cmd.type, 'CLICK_POINT');
  assert.equal(cmd.x, 420);
  assert.equal(cmd.y, 310);
});
