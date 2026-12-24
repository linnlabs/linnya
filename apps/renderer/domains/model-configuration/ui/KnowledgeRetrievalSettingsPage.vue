<template>
  <CapabilityModelAdditionView
    v-if="addition.addingKind.value"
    :kind="addition.addingKind.value"
    parent-title-key="settings.tabs.knowledgeRetrieval"
    @finished="addition.finish()"
  />
  <SettingsPage
    v-else
    :title="settingsMessage('settings.tabs.knowledgeRetrieval')"
  >
    <CapabilityModelSection
      kind="embedding"
      select-id="embeddingModelSelect"
      :hint="settingsMessage('settings.modelConfig.embedding.description')"
      @add="addition.start('embedding')"
    />
    <CapabilityModelSection
      kind="rerank"
      select-id="rerankModelSelect"
      @add="addition.start('rerank')"
    />
    <SettingsSection
      :title="settingsMessage('settings.models.knowledgeGraph.title')"
      :badge="settingsMessage('settings.badge.experimental')"
    >
      <AuxiliaryModelPurposeSelectGroup
        :purposes="KNOWLEDGE_AUXILIARY_MODEL_PURPOSES"
        id-prefix="knowledgeAuxiliaryModelSelect"
        :placeholder="settingsMessage('settings.models.knowledgeGraph.placeholder')"
      />
    </SettingsSection>
  </SettingsPage>
</template>

<script setup lang="ts">
import { SettingsPage, SettingsSection, useSettingsLocalization } from '@/domains/settings/public';
import { KNOWLEDGE_AUXILIARY_MODEL_PURPOSES } from '../features/purpose-model-bindings';
import AuxiliaryModelPurposeSelectGroup from '../features/purpose-model-bindings/ui/AuxiliaryModelPurposeSelectGroup.vue';
import type { ModelSettingsEntry } from '../definitions/modelSettingsPages';
import { useModelAddition } from '../orchestration/useModelAddition';
import CapabilityModelAdditionView from './CapabilityModelAdditionView.vue';
import CapabilityModelSection from './CapabilityModelSection.vue';

const props = defineProps<{
  /** 从别处直达添加时由设置壳转交；用户自己翻到这一页时没有。 */
  readonly entry?: ModelSettingsEntry;
}>();

const { settingsMessage } = useSettingsLocalization();
const addition = useModelAddition(['embedding', 'rerank'], () => props.entry);
</script>
