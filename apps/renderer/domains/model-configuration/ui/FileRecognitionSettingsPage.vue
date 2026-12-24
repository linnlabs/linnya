<template>
  <CapabilityModelAdditionView
    v-if="addition.addingKind.value"
    :kind="addition.addingKind.value"
    parent-title-key="settings.tabs.fileRecognition"
    @finished="addition.finish()"
  />
  <SettingsPage
    v-else
    :title="settingsMessage('settings.tabs.fileRecognition')"
  >
    <CapabilityModelSection
      kind="document_ocr"
      select-id="pdfOcrModelSelect"
      @add="addition.start('document_ocr')"
    />
    <SettingsSection :title="settingsMessage('settings.models.imageVision.title')">
      <ModelSlotSelectRow
        slot-id="image_vision"
        select-id="imageVisionModelSelect"
        placeholder-key="settings.modelConfig.imageVision.placeholder"
        select-title-key="settings.modelConfig.imageVision.selectTitle"
        :empty-hint="settingsMessage('settings.models.empty.imageVision')"
      />
    </SettingsSection>
    <CapabilityModelSection
      kind="audio_transcription"
      select-id="transcriptionModelSelect"
      @add="addition.start('audio_transcription')"
    />
  </SettingsPage>
</template>

<script setup lang="ts">
import { SettingsPage, SettingsSection, useSettingsLocalization } from '@/domains/settings/public';
import type { ModelSettingsEntry } from '../definitions/modelSettingsPages';
import { useModelAddition } from '../orchestration/useModelAddition';
import CapabilityModelAdditionView from './CapabilityModelAdditionView.vue';
import CapabilityModelSection from './CapabilityModelSection.vue';
import ModelSlotSelectRow from './ModelSlotSelectRow.vue';

const props = defineProps<{
  /** 从别处直达添加时由设置壳转交；用户自己翻到这一页时没有。 */
  readonly entry?: ModelSettingsEntry;
}>();

const { settingsMessage } = useSettingsLocalization();
const addition = useModelAddition(['document_ocr', 'audio_transcription'], () => props.entry);
</script>
