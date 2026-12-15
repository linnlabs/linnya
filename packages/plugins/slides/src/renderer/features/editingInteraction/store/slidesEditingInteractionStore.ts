import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import type { TextDraftPresentation, TextInputSession } from '../definitions/editingInteractionTypes';

export const useSlidesEditingInteractionStore = defineStore('slides-editing-interaction', () => {
  const textSession = shallowRef<TextInputSession>({ phase: 'idle' });
  const textDrafts = shallowRef<readonly TextDraftPresentation[]>([]);
  /** 写入失败后保留的文字是唯一“还没保存”的修改：保存屏障、命令条状态和舞台横幅都读这一个判断。 */
  const hasFailedTextDraft = computed(() => textDrafts.value.some(draft => draft.status === 'failed'));

  function setTextSession(session: TextInputSession): void { textSession.value = session; }
  function setTextDrafts(drafts: readonly TextDraftPresentation[]): void { textDrafts.value = drafts; }
  function $reset(): void {
    textSession.value = { phase: 'idle' };
    textDrafts.value = [];
  }
  return { textSession, textDrafts, hasFailedTextDraft, setTextSession, setTextDrafts, $reset };
});
