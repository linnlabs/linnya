<template>
  <transition name="document-reference-return-fade">
    <div
      v-if="current && current.targetDocumentId === currentDocumentId"
      class="document-reference-return"
    >
      <button
        type="button"
        class="document-reference-return__button"
        @click="goBack(current)"
      >
        <UndoIcon
          class="document-reference-return__icon"
          aria-hidden="true"
        />
        {{ resolveCurrentEditorMessage('editor.documentReference.return', { title: current.source.title }) }}
      </button>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import { UndoIcon } from '@linnya/renderer-ui/icons';
import { useFileStore } from '@/app/active-document';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import { returnToReferenceSource } from '../orchestration/openDocumentReferenceTarget';
import {
  clearReferenceReturn,
  referenceReturnState,
  type DocumentReferenceReturn,
} from '../store/referenceReturnStore';

/**
 * 点小节引用跳过来之后，文档底部的“回到‘来源’”。只在跳过来的那篇上显示；
 * 切到别的文档（包括点它回去）就收起，阅读位置由文档会话按离开时记下的恢复。
 */
const fileStore = useFileStore();
const current = computed(() => referenceReturnState.current);
const currentDocumentId = computed(() => fileStore.currentFilePath);

watch(currentDocumentId, documentId => {
  if (current.value && documentId !== current.value.targetDocumentId) clearReferenceReturn();
});

function goBack(value: DocumentReferenceReturn): void {
  void returnToReferenceSource(value).catch((error: unknown) => {
    console.warn('[document-reference] return to source failed', error);
  });
}
</script>
