<script setup lang="ts">
/**
 * 重新选择文件之后的整批修复，用表格自己的对话框：
 * ask    —— 先说清楚把哪个文件夹换成哪个，点“换到新位置”后再由 Host 弹系统确认框（用户 2026-12-12 选 A）；
 * result —— 查到的换成新路径，查不到的保持原样并列出来，整批可以撤回。
 * 按钮在点击处理里同步发出事件：确认要借这次点击的手势请 Host 弹框。
 */
import { AlertDialog } from '@linnya/renderer-ui';
import { computed } from 'vue';
import type { FileLinkRepairDialog } from '../definitions/fileLinks';
import type { FileLinkText } from '../functions/fileLinkText';

const props = defineProps<{ dialog: FileLinkRepairDialog; text: FileLinkText }>();
const emit = defineEmits<{ confirm: []; cancel: []; finish: [undo: boolean] }>();

const result = computed(() => {
  const dialog = props.dialog;
  if (dialog.step !== 'result') return null;
  const missing = dialog.notFound.length;
  if (dialog.replaced === 0) {
    return {
      title: props.text('base.file.repair.noneTitle'),
      message: props.text('base.file.repair.noneMessage', { count: missing }),
      sections: [],
      canUndo: false,
    };
  }
  return {
    title: props.text('base.file.repair.doneTitle', { count: dialog.replaced }),
    message: missing > 0 ? props.text('base.file.repair.doneMessage', { count: missing }) : props.text('base.file.repair.doneAll'),
    sections: missing > 0 ? [{ title: props.text('base.file.repair.notFound', { count: missing }), items: [...dialog.notFound] }] : [],
    canUndo: dialog.canUndo,
  };
});
</script>

<template>
  <AlertDialog
    v-if="dialog.step === 'ask'"
    :visible="true"
    :is-confirmation="true"
    :title="text('base.file.repair.askTitle')"
    :message="text('base.file.repair.askMessage', { count: dialog.count })"
    :sections="[
      { title: text('base.file.repair.from'), items: [dialog.fromFolder] },
      { title: text('base.file.repair.to'), items: [dialog.toFolder] },
    ]"
    :confirm-text="text('base.file.repair.confirm')"
    :cancel-text="text('base.file.repair.cancel')"
    width="460px"
    data-file-repair-dialog="ask"
    @confirm="emit('confirm')"
    @cancel="emit('cancel')"
    @close="emit('cancel')"
  >
    <p class="file-repair-note">{{ text('base.file.repair.note') }}</p>
  </AlertDialog>
  <AlertDialog
    v-else-if="result"
    :visible="true"
    :is-confirmation="result.canUndo"
    :close-is-cancel="false"
    :title="result.title"
    :message="result.message"
    :sections="result.sections"
    :confirm-text="text('base.file.repair.ok')"
    :cancel-text="text('base.file.repair.undo')"
    width="460px"
    data-file-repair-dialog="result"
    @confirm="emit('finish', false)"
    @cancel="emit('finish', true)"
    @close="emit('finish', false)"
  />
</template>
