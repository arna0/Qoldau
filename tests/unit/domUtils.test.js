// @vitest-environment happy-dom
import { beforeEach, describe, expect, test } from 'vitest';
import {
  getAccessibleLabel,
  isEditableElement,
  isSecretField,
  pointToRectDistance,
  querySelectorAllDeep,
  setNativeInputValue,
} from '../../src/content/domUtils.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('getAccessibleLabel', () => {
  test('prefers aria-label, then aria-labelledby, then text', () => {
    document.body.innerHTML = `
      <span id="lbl">Search the site</span>
      <button id="a" aria-label="Play video">▶</button>
      <button id="b" aria-labelledby="lbl"></button>
      <button id="c">  Next   page </button>`;
    expect(getAccessibleLabel(document.getElementById('a'))).toBe('Play video');
    expect(getAccessibleLabel(document.getElementById('b'))).toBe('Search the site');
    expect(getAccessibleLabel(document.getElementById('c'))).toBe('Next page');
  });

  test('falls back to the tag name and truncates long labels', () => {
    document.body.innerHTML = `<div id="d"></div><button id="e">${'x'.repeat(100)}</button>`;
    expect(getAccessibleLabel(document.getElementById('d'))).toBe('div');
    expect(getAccessibleLabel(document.getElementById('e'))).toHaveLength(56);
  });
});

describe('field classification', () => {
  test('isEditableElement accepts text inputs and rejects buttons', () => {
    document.body.innerHTML = `<input id="t"><input id="s" type="submit"><textarea id="ta"></textarea><button id="b">x</button>`;
    expect(isEditableElement(document.getElementById('t'))).toBe(true);
    expect(isEditableElement(document.getElementById('ta'))).toBe(true);
    expect(isEditableElement(document.getElementById('s'))).toBe(false);
    expect(isEditableElement(document.getElementById('b'))).toBe(false);
  });

  test('isSecretField detects password, card and OTP fields', () => {
    document.body.innerHTML = `
      <input id="p" type="password">
      <input id="cc" autocomplete="cc-number">
      <input id="otp" autocomplete="one-time-code">
      <input id="q" type="search">`;
    expect(isSecretField(document.getElementById('p'))).toBe(true);
    expect(isSecretField(document.getElementById('cc'))).toBe(true);
    expect(isSecretField(document.getElementById('otp'))).toBe(true);
    expect(isSecretField(document.getElementById('q'))).toBe(false);
  });
});

test('setNativeInputValue updates the value', () => {
  document.body.innerHTML = `<input id="i">`;
  const input = document.getElementById('i');
  setNativeInputValue(input, 'hello');
  expect(input.value).toBe('hello');
});

test('querySelectorAllDeep finds elements inside open shadow roots', () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<button class="inner">Inside</button>';
  document.body.insertAdjacentHTML('beforeend', '<button>Outside</button>');
  const labels = querySelectorAllDeep('button').map((b) => b.textContent);
  expect(labels).toEqual(expect.arrayContaining(['Inside', 'Outside']));
});

test('pointToRectDistance is 0 inside and Euclidean outside', () => {
  const rect = { left: 0, top: 0, right: 10, bottom: 10 };
  expect(pointToRectDistance(5, 5, rect)).toBe(0);
  expect(pointToRectDistance(13, 14, rect)).toBe(5);
});
