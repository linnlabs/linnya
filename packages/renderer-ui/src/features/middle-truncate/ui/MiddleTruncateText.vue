<template>
  <span v-bind="rootAttributes"><span :class="MIDDLE_TRUNCATE_CLASSES.text">{{ text }}</span></span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { MiddleTruncateTextProps } from '../definitions/middleTruncate';
import { MIDDLE_TRUNCATE_ATTRIBUTES, MIDDLE_TRUNCATE_CLASSES } from '../definitions/middleTruncateClassNames';
import { splitMiddleTruncateText } from '../functions/splitMiddleTruncateText';

/**
 * 单行名称的中间截断：放不下时截掉中段，保留开头和结尾（版本号、扩展名），如“Q4-boar…final-v3.pdf”。
 * 放得下时与普通文字一样完整显示。外层元素只需给出宽度约束（块级或 min-width: 0 的弹性子项）。
 * DOM 里只有完整原文一个文字节点，两段显示文字放在根节点属性上由样式画出，原因见样式文件。
 */
const props = defineProps<MiddleTruncateTextProps>();
const rootAttributes = computed(() => {
  const { head, tail } = splitMiddleTruncateText(props.text);
  return {
    class: MIDDLE_TRUNCATE_CLASSES.root,
    [MIDDLE_TRUNCATE_ATTRIBUTES.head]: head,
    [MIDDLE_TRUNCATE_ATTRIBUTES.tail]: tail,
  };
});
</script>
