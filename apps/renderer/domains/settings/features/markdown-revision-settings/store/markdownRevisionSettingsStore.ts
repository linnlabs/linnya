import { DEFAULT_MARKDOWN_REVISION_MODE, type MarkdownRevisionSettings } from '@app/schemas';
import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { RevisionSettingsLoadState, RevisionSettingsSaveState } from '../definitions/markdownRevisionSettings';

export const useMarkdownRevisionSettingsStore = defineStore('markdownRevisionSettings', () => {
  const mode = ref<MarkdownRevisionSettings['mode']>(DEFAULT_MARKDOWN_REVISION_MODE);
  const loadState = ref<RevisionSettingsLoadState>('idle');
  const saveState = ref<RevisionSettingsSaveState>('idle');

  function beginLoad() {
    loadState.value = 'loading';
    saveState.value = 'idle';
  }
  function loadFailed() {
    loadState.value = 'unavailable';
  }
  function applySettings(settings: MarkdownRevisionSettings) {
    mode.value = settings.mode;
    loadState.value = 'ready';
    saveState.value = 'idle';
  }
  function beginSave(settings: MarkdownRevisionSettings) {
    mode.value = settings.mode;
    saveState.value = 'saving';
  }
  function saveFailed(previous: MarkdownRevisionSettings['mode']) {
    mode.value = previous;
    saveState.value = 'failed';
  }

  return { mode, loadState, saveState, beginLoad, loadFailed, applySettings, beginSave, saveFailed };
});
