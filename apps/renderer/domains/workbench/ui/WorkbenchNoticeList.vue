<!-- 异常提示：告诉用户出了什么事，不算进“需要你”。 -->
<template>
  <ul class="workbench-list workbench-notices">
    <li v-for="{ notice, reason } in items" :key="`${notice.kind}:${notice.id}`">
      <button type="button" class="workbench-row workbench-notice" data-testid="workbench-notice" @click="emit('open', notice)">
        <span class="workbench-notice__kind" :class="{ 'is-error': notice.kind === 'run_failed' }">{{ workbenchMessage(KINDS[notice.kind]) }}</span>
        <span class="workbench-row__main workbench-notice__main">
          <span class="workbench-notice__title">{{ notice.title ?? workbenchMessage('workbench.untitledConversation') }}</span>
          <span v-if="reason" class="workbench-notice__reason">{{ reason }}</span>
        </span>
        <span class="workbench-row__time">{{ historyTime(notice.at) }}</span>
      </button>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { WorkbenchNotice } from '@app/schemas/workbench';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';

const props = defineProps<{ readonly notices: readonly WorkbenchNotice[] }>();
const emit = defineEmits<{ open: [notice: WorkbenchNotice] }>();

const { workbenchMessage } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
const { describeNoticeReason } = useWorkbenchPresentation();
const items = computed(() => props.notices.map(notice => ({ notice, reason: describeNoticeReason(notice) })));

const KINDS = {
  run_failed: 'workbench.notices.runFailed',
  run_interrupted: 'workbench.notices.runInterrupted',
  schedule_paused: 'workbench.notices.schedulePaused',
} as const;
</script>
