<template>
  <SettingsPage>
    <SettingsSection>
      <SettingsSwitchRow
        v-model="automaticTitleEnabled"
        :label="settingsMessage('settings.conversation.automaticTitle.label')"
        :description="settingsMessage('settings.conversation.automaticTitle.description')"
      />
    </SettingsSection>

    <SettingsSection :title="settingsMessage('settings.conversation.revisions.title')">
      <SettingsState
        v-if="revisionStore.loadState === 'unavailable'"
        kind="unavailable"
        :message="settingsMessage('settings.conversation.revisions.unavailable')"
      />
      <template v-else>
        <SettingsSwitchRow
          :model-value="revisionStore.mode === 'auto_accept'"
          :label="settingsMessage('settings.conversation.revisions.autoAccept')"
          :description="settingsMessage('settings.conversation.revisions.description')"
          :disabled="isRevisionBusy"
          @update:model-value="toggleAutoAcceptRevisions"
        />
        <SettingsFeedback
          v-if="revisionStore.saveState === 'failed'"
          kind="error"
          :message="settingsMessage('settings.conversation.revisions.saveFailed')"
        />
      </template>
    </SettingsSection>

    <SettingsSection :title="settingsMessage('settings.conversation.notifications.title')">
      <SettingsState
        v-if="attentionStore.loadState === 'unavailable'"
        kind="unavailable"
        :message="settingsMessage('settings.conversation.notifications.unavailable')"
      />
      <template v-else>
        <SettingsSwitchRow
          :model-value="attentionStore.enabled"
          :label="settingsMessage('settings.conversation.notifications.label')"
          :description="settingsMessage('settings.conversation.notifications.description')"
          :disabled="isAttentionBusy"
          @update:model-value="toggleAttentionNotifications"
        />
        <SettingsFeedback
          v-if="attentionStore.saveState === 'failed'"
          kind="error"
          :message="settingsMessage('settings.conversation.notifications.saveFailed')"
        />
      </template>
    </SettingsSection>
  </SettingsPage>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useConversationTitleSettingsStore } from '@/domains/conversation/features/conversation-title';
import {
  loadConversationAttentionSettings,
  setConversationAttentionEnabled,
} from '../../features/conversation-attention-settings/orchestration/conversationAttentionSettingsActions';
import { useConversationAttentionSettingsStore } from '../../features/conversation-attention-settings/store/conversationAttentionSettingsStore';
import { loadMarkdownRevisionSettings, setMarkdownRevisionMode } from '../../features/markdown-revision-settings/orchestration/markdownRevisionSettingsActions';
import { useMarkdownRevisionSettingsStore } from '../../features/markdown-revision-settings/store/markdownRevisionSettingsStore';
import { SettingsFeedback, SettingsPage, SettingsSection, SettingsState, SettingsSwitchRow } from '../kit';
import { useSettingsLocalization } from '../useSettingsLocalization';

const conversationTitleSettingsStore = useConversationTitleSettingsStore();
const attentionStore = useConversationAttentionSettingsStore();
const revisionStore = useMarkdownRevisionSettingsStore();
const { settingsMessage } = useSettingsLocalization();

const automaticTitleEnabled = computed({
  get: () => conversationTitleSettingsStore.isAutomaticTitleEnabled,
  set: (enabled: boolean) => conversationTitleSettingsStore.setAutomaticTitleEnabled(enabled),
});

const isAttentionBusy = computed(() => (
  attentionStore.loadState === 'loading' || attentionStore.saveState === 'saving'
));

const isRevisionBusy = computed(() => (
  revisionStore.loadState !== 'ready' || revisionStore.saveState === 'saving'
));

function toggleAutoAcceptRevisions(enabled: boolean): void {
  void setMarkdownRevisionMode(enabled ? 'auto_accept' : 'review');
}

function toggleAttentionNotifications(enabled: boolean): void {
  void setConversationAttentionEnabled(enabled);
}

onMounted(() => {
  void loadMarkdownRevisionSettings();
  void loadConversationAttentionSettings();
});
</script>
