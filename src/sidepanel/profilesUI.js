// Side-panel controls for user profiles (see shared/profiles.js).
// Switching reloads the panel so every module starts from the new person's
// settings, and tells the background hub to re-read them for the page HUD.

import { createProfileStore } from '../shared/profiles.js';
import { MSG } from '../shared/settings.js';

export function initProfilesUI({ tr, appendLog, beforeSwitch = async () => {}, reload = () => location.reload() }) {
  const store = createProfileStore();
  const select = document.getElementById('profile-select');
  const nameInput = document.getElementById('profile-name-input');
  const addBtn = document.getElementById('profile-add-btn');
  const renameBtn = document.getElementById('profile-rename-btn');
  const deleteBtn = document.getElementById('profile-delete-btn');
  if (!select) return null;

  async function render() {
    const { activeId, profiles } = await store.list();
    select.replaceChildren(
      ...profiles.map((p) => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.id === 'default' && p.name === 'Default' ? tr('profileDefaultName') : p.name;
        opt.selected = p.id === activeId;
        return opt;
      })
    );
    deleteBtn.disabled = profiles.length <= 1;
    return { activeId, profiles };
  }

  async function switchTo(id) {
    await beforeSwitch();
    const changed = await store.switchTo(id);
    if (!changed) return;
    appendLog('SYS', `${tr('profileSwitched')}: ${select.selectedOptions[0]?.textContent || id}`);
    try {
      await chrome.runtime.sendMessage({ type: MSG.PROFILE_SWITCHED });
    } catch {
      // Background may be restarting; it re-reads settings on startup anyway.
    }
    reload();
  }

  select.addEventListener('change', () => switchTo(select.value));

  addBtn.addEventListener('click', async () => {
    const id = await store.create(nameInput.value);
    nameInput.value = '';
    await render();
    await switchTo(id);
  });

  renameBtn.addEventListener('click', async () => {
    if (!nameInput.value.trim()) {
      nameInput.focus();
      return;
    }
    await store.rename(select.value, nameInput.value);
    nameInput.value = '';
    await render();
  });

  deleteBtn.addEventListener('click', async () => {
    const { activeId, profiles } = await store.list();
    const other = profiles.find((p) => p.id !== activeId);
    if (!other) return;
    // Move to another profile first, then remove the one that was active.
    await beforeSwitch();
    await store.switchTo(other.id);
    await store.remove(activeId);
    appendLog('SYS', `Profile deleted; now using ${other.name}.`);
    try {
      await chrome.runtime.sendMessage({ type: MSG.PROFILE_SWITCHED });
    } catch {
      // optional
    }
    reload();
  });

  render();
  return { render, store };
}
