<!-- 应用级入口：无论停在哪一页，有清单等确认就显示。全部办成时不另外提示，对话里会继续说明。 -->
<template>
  <WorkbenchBatchDialog
    v-if="presence.retained.value"
    :visible="store.batch !== null"
    :batch="presence.retained.value"
    :submitting="submitting"
    :failed="failed"
    @reply="reply"
    @after-leave="presence.onAfterLeave"
  />
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { useModalPresence } from '@linnya/renderer-ui';
import { useNotificationStore } from '@/app/notification';
import { submitWorkbenchBatch, useWorkbenchBatchStore, useWorkbenchLocalization, WorkbenchBatchDialog } from '@/domains/workbench';

const store = useWorkbenchBatchStore();
const notifications = useNotificationStore();
const { workbenchMessage } = useWorkbenchLocalization();
const presence = useModalPresence(() => store.batch);
const submitting = ref(false);
const failed = ref(false);
watch(() => store.batch?.id, () => { failed.value = false; });

async function reply(itemIds: readonly string[] | null): Promise<void> {
  if (store.batch === null || submitting.value) return;
  submitting.value = true;
  failed.value = false;
  try {
    const outcome = await submitWorkbenchBatch(store.batch.id, itemIds);
    if (outcome.kind === 'closed') {
      if (itemIds !== null) notifications.show(workbenchMessage('workbench.batch.closed'), 'warning');
    } else if (outcome.changed + outcome.failed > 0) {
      const { done, changed, failed: failures } = outcome;
      notifications.show(workbenchMessage('workbench.batch.partial', { done, changed, failed: failures }), 'warning');
    }
  } catch (error: unknown) {
    console.warn('[workbench] 提交确认清单失败', error);
    failed.value = true;
  } finally {
    submitting.value = false;
  }
}
</script>
