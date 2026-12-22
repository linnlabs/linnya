<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';

/** 唯一值冲突说明后面的“打开该记录”。网格的格内编辑、浮层和记录详情里的原位编辑都用它。 */
withDefaults(defineProps<{ translate?: GridTranslateFn }>(), {
  translate: defaultGridMessageTranslate,
});
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <!-- 按下时不让输入框失焦：失焦会按提交处理，输入的内容要原样留着。 -->
  <BaseButton
    variant="plain"
    tone="accent"
    size="sm"
    class="base-grid__conflict-open"
    data-open-unique-conflict="true"
    @mousedown.prevent
    @click="emit('open')"
  >
    {{ formatGridMessage(translate, 'base.grid.edit.openUniqueConflict') }}
  </BaseButton>
</template>
