<template>
  <!-- 取消是用户自己的操作，不用错误色，也不展开运行内核的英文说明。 -->
  <div v-if="inline" class="tool-calls-message tool-inline-line" role="status">
    <component :is="icon" v-if="icon" class="tool-inline-line__icon" />
    <span class="tool-inline-line__text">{{ label }}</span>
  </div>
  <div v-else class="tool-calls-message tool-card">
    <div
      class="tool-card__header"
      :class="{ 'tool-card__header--static tool-card__header--no-hover': !$slots.default }"
      @click="isCollapsed = !isCollapsed"
    >
      <div class="tool-card__title">
        <span class="tool-card__name">{{ label }}</span>
      </div>
      <div v-if="$slots.default" class="header-controls">
        <ChevronIcon :direction="isCollapsed ? 'down' : 'up'" class="collapse-icon" />
      </div>
    </div>
    <div v-if="$slots.default" v-show="!isCollapsed" class="tool-card__content">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, type Component } from 'vue';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { useConversationLocalization } from '../../useConversationLocalization';

/** 随运行一起被取消的工具调用；默认插槽是工具声明“出错也保留”的专用内容。 */
const props = defineProps<{
  title: string;
  icon: Component | null;
  inline: boolean;
}>();

const { conversationMessage } = useConversationLocalization();
const label = computed(() => conversationMessage('conversation.tool.cancelled.title', { title: props.title }));
const isCollapsed = ref(true);
</script>
