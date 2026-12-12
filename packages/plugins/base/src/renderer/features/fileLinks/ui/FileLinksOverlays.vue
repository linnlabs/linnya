<script setup lang="ts">
/** 表格页挂一次：打不开时的就近说明、整批修复的两个对话框。状态都在 useFileLinks 里。 */
import { computed } from 'vue';
import type { GridTranslateFn } from '../../grid/messages';
import { createFileLinkText } from '../functions/fileLinkText';
import type { useFileLinks } from '../orchestration/useFileLinks';
import FileLinkOpenNotice from './FileLinkOpenNotice.vue';
import FileLinkRepairDialog from './FileLinkRepairDialog.vue';

const props = defineProps<{
  controller: ReturnType<typeof useFileLinks>;
  translate: GridTranslateFn;
}>();

const text = computed(() => createFileLinkText(props.translate, props.controller.runtime.platform));

function reveal(): void {
  const notice = props.controller.openNotice.value;
  props.controller.closeOpenNotice();
  if (notice) props.controller.runtime.reveal(notice.locator);
}
</script>

<template>
  <FileLinkOpenNotice
    v-if="controller.openNotice.value"
    :notice="controller.openNotice.value"
    :reveal-label="text('base.file.action.reveal')"
    @reveal="reveal"
    @close="controller.closeOpenNotice"
  />
  <FileLinkRepairDialog
    v-if="controller.repairDialog.value"
    :dialog="controller.repairDialog.value"
    :text="text"
    @confirm="controller.confirmRepair"
    @cancel="controller.cancelRepair"
    @finish="controller.finishRepair"
  />
</template>
