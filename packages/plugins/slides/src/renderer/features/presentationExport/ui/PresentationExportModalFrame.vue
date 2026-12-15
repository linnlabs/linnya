<template>
  <Modal
    :is-visible="isVisible"
    :title="title"
    width="480px"
    scroll-mode="content"
    :close-on-overlay-click="!isExporting"
    :close-on-esc="!isExporting"
    @close="close"
  >
    <div class="slides-export-modal">
      <slot />
      <template v-if="failure">
        <p class="slides-export-modal__error">
          {{ failure.text }}
        </p>
        <!-- 原文语言不随界面切换，只放进可复制的错误日志。 -->
        <SlidesDraftFailureLog
          v-if="failure.log"
          :log="failure.log"
        />
      </template>
    </div>

    <template #footer>
      <div class="slides-export-modal__footer">
        <ActionButtons
          :primary-action-text="message(isExporting ? 'slides.export.exporting' : 'slides.export.confirm')"
          :secondary-action-text="message('slides.export.cancel')"
          :is-primary-action-disabled="isExporting"
          :is-secondary-action-disabled="isExporting"
          @primary-click="runPresentationExport(format)"
          @secondary-click="close"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { useLocalization } from '@app/localization';
import { ActionButtons } from '@linnya/renderer-ui';
import { Modal } from '@linnya/renderer-ui';
import type { PresentationExportUiFormat } from '../definitions/presentationExportUi';
import { runPresentationExport } from '../orchestration/presentationExportWorkflow';
import { usePresentationExportStore } from '../store/presentationExportStore';
import { usePresentationExportMessages } from './usePresentationExportMessages';
import { describePresentationExportFailure } from '../functions/describePresentationExportFailure';
import { SlidesDraftFailureLog } from '../../documentBuildFailure';

const props = defineProps<{
  readonly format: PresentationExportUiFormat;
  readonly title: string;
}>();

const message = usePresentationExportMessages();
const { message: translate } = useLocalization();
const exportStore = usePresentationExportStore();
const { activeDialog, failure: exportFailure, isExporting } = storeToRefs(exportStore);
const failure = computed(() =>
  exportFailure.value ? describePresentationExportFailure(exportFailure.value, message, translate) : null,
);
const isVisible = computed(() => activeDialog.value === props.format);

function close(): void {
  exportStore.close();
}
</script>
