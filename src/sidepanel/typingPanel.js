// Side-panel controls for the on-page keyboard and AAC phrase board:
// the two toggle buttons, the "open keyboard automatically" option and the
// family's own phrases editor. The panels themselves live in the content
// script (content/keyboard.js, content/aacBoard.js).

import { AAC_STORAGE_KEY, formatCustomPhrases, parseCustomPhrases } from '../shared/aacPhrases.js';
import { format } from '../shared/i18n.js';

export function initTypingPanel({
  tr,
  appendLog = () => {},
  runTabCommand,
  getLang = () => 'en-US',
  storage = globalThis.chrome?.storage?.local,
}) {
  const keyboardToggleBtn = document.getElementById('keyboard-toggle-btn');
  const keyboardAutoCheck = document.getElementById('keyboard-auto-check');
  const aacToggleBtn = document.getElementById('aac-toggle-btn');
  const aacCustomInput = document.getElementById('aac-custom-input');
  const aacCustomSaveBtn = document.getElementById('aac-custom-save-btn');
  const aacCustomStatus = document.getElementById('aac-custom-status');

  async function toggleKeyboard(action = 'toggle') {
    return runTabCommand({ type: 'KEYBOARD', action, lang: getLang() }, `KEYBOARD(${action})`, ({ response }) => {
      keyboardToggleBtn?.setAttribute('aria-pressed', String(Boolean(response.visible)));
      if (response.visible) aacToggleBtn?.setAttribute('aria-pressed', 'false');
      appendLog('RX', `KEYBOARD ${response.visible ? 'shown' : 'hidden'} (${response.lang})`);
    });
  }

  async function toggleAacBoard(action = 'toggle') {
    return runTabCommand({ type: 'AAC_BOARD', action, lang: getLang() }, `AAC_BOARD(${action})`, ({ response }) => {
      aacToggleBtn?.setAttribute('aria-pressed', String(Boolean(response.visible)));
      if (response.visible) keyboardToggleBtn?.setAttribute('aria-pressed', 'false');
      appendLog('RX', `AAC_BOARD ${response.visible ? 'shown' : 'hidden'} (${response.lang})`);
    });
  }

  keyboardToggleBtn?.addEventListener('click', () => toggleKeyboard('toggle'));
  aacToggleBtn?.addEventListener('click', () => toggleAacBoard('toggle'));

  keyboardAutoCheck?.addEventListener('change', () => {
    storage?.set({ qoldauKeyboardAuto: keyboardAutoCheck.checked })?.catch?.(() => {});
  });

  aacCustomSaveBtn?.addEventListener('click', async () => {
    const custom = parseCustomPhrases(aacCustomInput.value);
    try {
      await storage.set({ [AAC_STORAGE_KEY]: { custom } });
      aacCustomInput.value = formatCustomPhrases(custom);
      aacCustomStatus.textContent = format(tr('aacSaved'), { n: custom.length });
    } catch {
      aacCustomStatus.textContent = tr('aacSaveFailed');
    }
  });

  storage
    ?.get(['qoldauKeyboardAuto', AAC_STORAGE_KEY])
    .then((stored) => {
      if (keyboardAutoCheck) keyboardAutoCheck.checked = stored?.qoldauKeyboardAuto !== false;
      if (aacCustomInput) aacCustomInput.value = formatCustomPhrases(stored?.[AAC_STORAGE_KEY]?.custom);
    })
    .catch(() => {});

  return { toggleKeyboard, toggleAacBoard };
}
