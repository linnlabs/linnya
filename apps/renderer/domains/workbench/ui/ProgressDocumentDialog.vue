<!-- 给项目指定一份进展文档：按名称查找，点一份即保存。 -->
<template>
  <Modal
    :is-visible="visible"
    :title="workbenchMessage('workbench.progress.dialogTitle')"
    width="480px"
    max-height="560px"
    @close="emit('close')"
  >
    <div class="workbench-picker">
      <p class="workbench-picker__hint">{{ workbenchMessage('workbench.progress.dialogHint') }}</p>
      <CustomTextInput
        v-model="keyword"
        type="search"
        clearable
        :placeholder="workbenchMessage('workbench.progress.search')"
        :aria-label="workbenchMessage('workbench.progress.search')"
        data-testid="workbench-progress-search"
      />
      <p v-if="state === 'error'" class="workbench-picker__empty" role="alert">{{ workbenchMessage('workbench.progress.searchFailed') }}</p>
      <p v-else-if="state === 'ready' && candidates.length === 0" class="workbench-picker__empty">{{ workbenchMessage('workbench.progress.noCandidate') }}</p>
      <ul v-else class="workbench-picker__list" data-linnya-scrollbar>
        <li v-for="candidate in candidates" :key="candidate.documentId">
          <button
            type="button"
            class="workbench-picker__item"
            :aria-current="candidate.documentId === currentDocumentId ? 'true' : undefined"
            data-testid="workbench-progress-candidate"
            @click="emit('select', candidate.documentId)"
          >
            <MiddleTruncateText :text="candidate.title" />
            <CheckmarkIcon v-if="candidate.documentId === currentDocumentId" class="workbench-picker__check" />
          </button>
        </li>
      </ul>
    </div>
  </Modal>
</template>

<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import type { DocumentReferenceCandidate } from '@app/schemas';
import { CustomTextInput, MiddleTruncateText, Modal } from '@linnya/renderer-ui';
import { CheckmarkIcon } from '@linnya/renderer-ui/icons';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{
  readonly visible: boolean;
  readonly currentDocumentId: string | null;
  readonly search: (keyword: string) => Promise<readonly DocumentReferenceCandidate[]>;
}>();
const emit = defineEmits<{ close: []; select: [documentId: string] }>();

const { workbenchMessage } = useWorkbenchLocalization();
const keyword = ref('');
const candidates = shallowRef<readonly DocumentReferenceCandidate[]>([]);
const state = ref<'loading' | 'ready' | 'error'>('loading');
let latest = 0;

/** 连续输入时只认最后一次的结果，先发的慢请求不能盖掉后发的。 */
async function load(): Promise<void> {
  const request = ++latest;
  try {
    const found = await props.search(keyword.value.trim());
    if (request !== latest) return;
    candidates.value = found;
    state.value = 'ready';
  } catch (error: unknown) {
    if (request !== latest) return;
    console.warn('[workbench] 查找进展文档失败', error);
    state.value = 'error';
  }
}

watch(() => props.visible, visible => {
  if (!visible) return;
  keyword.value = '';
  state.value = 'loading';
  void load();
}, { immediate: true });
watch(keyword, () => { if (props.visible) void load(); });
</script>
