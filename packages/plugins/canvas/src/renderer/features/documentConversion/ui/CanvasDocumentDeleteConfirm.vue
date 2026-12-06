<template>
  <AlertDialog
    :visible="target !== null"
    :title="t('canvas.convert.deleteTitle')"
    :message="target ? t('canvas.convert.deleteMessage', { name: target.name }) : ''"
    :confirm-text="t('canvas.convert.deleteConfirm')"
    :cancel-text="t('canvas.convert.cancel')"
    :is-confirmation="true"
    :is-dangerous-action="true"
    :close-is-cancel="true"
    @confirm="emit('confirm')"
    @cancel="conversion.cancelRemoveDocument"
    @close="conversion.cancelRemoveDocument"
  />
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { AlertDialog } from '@linnya/renderer-ui';
import { canvasText as t } from '../../localization';
import type { CanvasDocumentConversion } from '../orchestration/createCanvasDocumentConversion';
const props = defineProps<{ conversion: CanvasDocumentConversion }>();
// 真正删除交给页面执行：失败进画布状态区，和其他画布动作同一条报错路径。
const emit = defineEmits<{ confirm: [] }>();
const target = computed(() => props.conversion.state.deleteTarget.value);
</script>
