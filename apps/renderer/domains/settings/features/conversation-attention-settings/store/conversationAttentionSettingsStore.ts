import {
  CONVERSATION_ATTENTION_ENABLED_DEFAULT,
  type ConversationAttentionSettings,
} from '@app/schemas/conversation-attention';
import { defineStore } from 'pinia';
import { ref } from 'vue';
import type {
  ConversationAttentionSettingsLoadState,
  ConversationAttentionSettingsSaveState,
} from '../definitions/conversationAttentionSettingsGateway';

/** 只保存通知总开关的同步投影状态；异步读写在 orchestration。 */
export const useConversationAttentionSettingsStore = defineStore('conversationAttentionSettings', () => {
  const loadState = ref<ConversationAttentionSettingsLoadState>('idle');
  const saveState = ref<ConversationAttentionSettingsSaveState>('idle');
  const enabled = ref<boolean>(CONVERSATION_ATTENTION_ENABLED_DEFAULT);

  function beginLoad(): void {
    loadState.value = 'loading';
    saveState.value = 'idle';
  }

  function loadSucceeded(settings: ConversationAttentionSettings): void {
    enabled.value = settings.enabled;
    loadState.value = 'ready';
    saveState.value = 'idle';
  }

  function loadFailed(): void {
    loadState.value = 'unavailable';
    saveState.value = 'idle';
  }

  function beginSave(): void {
    saveState.value = 'saving';
  }

  function saveSucceeded(settings: ConversationAttentionSettings): void {
    enabled.value = settings.enabled;
    loadState.value = 'ready';
    saveState.value = 'saved';
  }

  function saveFailed(): void {
    saveState.value = 'failed';
  }

  return {
    loadState,
    saveState,
    enabled,
    beginLoad,
    loadSucceeded,
    loadFailed,
    beginSave,
    saveSucceeded,
    saveFailed,
  };
});
