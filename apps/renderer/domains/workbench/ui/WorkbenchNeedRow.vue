<!-- 一件要用户动手的事。整行可点，右侧的动作词说明点了之后做什么。 -->
<template>
  <button type="button" class="workbench-row workbench-need" data-testid="workbench-need" @click="emit('open')">
    <span class="workbench-need__kind">{{ text.kind }}</span>
    <span class="workbench-row__main">
      <span class="workbench-row__title">{{ text.title }}</span>
      <span class="workbench-row__detail">
        {{ historyTime(need.since) }}<template v-if="text.detail"><span class="workbench-row__separator" aria-hidden="true">·</span>{{ text.detail }}</template>
      </span>
    </span>
    <span class="workbench-need__action">{{ text.action }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { WorkbenchNeed } from '@app/schemas/workbench';
import { presentWorkbenchNeed } from '../functions/presentWorkbenchNeed';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';

const props = defineProps<{ readonly need: WorkbenchNeed }>();
const emit = defineEmits<{ open: [] }>();

const { workbenchMessage } = useWorkbenchLocalization();
const { describeApprovalReason } = useWorkbenchPresentation();
const { historyTime } = useHistoryTime();
const text = computed(() => presentWorkbenchNeed(props.need, workbenchMessage, describeApprovalReason));
</script>
