<template>
  <SettingsPage :title="settingsMessage('settings.tabs.aiFeatures')">
    <SettingsSection>
      <SettingsSwitchRow
        v-model="automaticTitleEnabled"
        :label="settingsMessage('settings.aiFeatures.automaticTitle.label')"
      />
      <SettingsSwitchRow
        v-model="usesRecommendedModels"
        :label="settingsMessage('settings.aiFeatures.recommended.label')"
        :description="settingsMessage('settings.aiFeatures.recommended.description')"
      />
    </SettingsSection>
    <template v-if="!usesRecommendedModels">
      <SettingsSection :title="settingsMessage('settings.aiFeatures.group.conversation')">
        <AuxiliaryModelPurposeSelectGroup
          :purposes="CONVERSATION_AUXILIARY_MODEL_PURPOSES"
          id-prefix="conversationAuxiliaryModelSelect"
        />
      </SettingsSection>
      <SettingsSection :title="settingsMessage('settings.aiFeatures.group.documents')">
        <AuxiliaryModelPurposeSelectGroup
          :purposes="DOCUMENT_AUXILIARY_MODEL_PURPOSES"
          id-prefix="documentAuxiliaryModelSelect"
        />
      </SettingsSection>
    </template>
  </SettingsPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useConversationTitleSettingsStore } from '@/domains/conversation/features/conversation-title';
import {
  AuxiliaryModelPurposeSelectGroup,
  CONVERSATION_AUXILIARY_MODEL_PURPOSES,
  DOCUMENT_AUXILIARY_MODEL_PURPOSES,
  setAuxiliaryModelMode,
  useModelPurposeBindings,
} from '@/domains/model-configuration';
import { SettingsPage, SettingsSection, SettingsSwitchRow } from '../kit';
import { useSettingsLocalization } from '../useSettingsLocalization';

const conversationTitleSettingsStore = useConversationTitleSettingsStore();
const modelBindings = useModelPurposeBindings();
const { settingsMessage } = useSettingsLocalization();

const automaticTitleEnabled = computed({
  get: () => conversationTitleSettingsStore.isAutomaticTitleEnabled,
  set: (enabled: boolean) => conversationTitleSettingsStore.setAutomaticTitleEnabled(enabled),
});
// 打开时各项功能都用主模型；关闭才展开逐项选择，以前选过的模型原样还在。
const usesRecommendedModels = computed({
  get: () => modelBindings.effectiveAuxiliaryModelMode.value === 'recommended',
  set: (enabled: boolean) => setAuxiliaryModelMode(enabled ? 'recommended' : 'custom'),
});
</script>
