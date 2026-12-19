<!-- 一段列表的“再显示 N 项 / 收起”。 -->
<template>
  <button v-if="list.expandable.value" type="button" class="workbench-more" @click="list.toggle()">
    {{ list.expanded.value ? workbenchMessage('workbench.less') : workbenchMessage('workbench.more', { count: list.hiddenCount.value }) }}
  </button>
</template>

<script setup lang="ts" generic="T">
import type { CappedList } from './useCappedList';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

defineProps<{ readonly list: CappedList<T> }>();
const { workbenchMessage } = useWorkbenchLocalization();
</script>
