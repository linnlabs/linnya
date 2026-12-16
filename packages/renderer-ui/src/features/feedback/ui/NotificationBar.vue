<template>
  <Transition name="notification-fade" :appear="position === 'stack'">
    <div
      v-if="visible"
      class="notification-bar"
      :class="[`notification-type-${type}`, `notification-bar--${position}`, { 'notification-bar--has-actions': hasActions }]"
      :style="position === 'stack' ? undefined : { right: `${right}px`, bottom: bottom === undefined ? undefined : `${bottom}px` }"
      :role="type === 'error' ? 'alert' : 'status'"
      :aria-live="type === 'error' ? 'assertive' : 'polite'"
      @mouseenter="hovered = true"
      @mouseleave="hovered = false"
      @focusin="focused = true"
      @focusout="focused = false"
    >
      <component :is="icons[type]" class="notification-icon" />
      <div class="notification-content">{{ message }}</div>
      <div v-if="hasActions" class="notification-actions">
        <!-- 已发布的容器内通知自带整组操作，不能再追加第二个关闭按钮。 -->
        <slot name="actions">
          <BaseButton v-if="actionLabel" variant="plain" tone="accent" size="sm" @click="emit('action')">
            {{ actionLabel }}
          </BaseButton>
          <IconButton v-if="closable" :label="sharedComponentMessage('shared.modal.close')" size="sm" @click="emit('close')">
            <CloseIcon />
          </IconButton>
        </slot>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, ref, useSlots, watch } from 'vue';
import { CheckmarkIcon, CloseIcon, ErrorCircleIcon, InfoIcon } from '../../../icons';
import { useSharedComponentLocalization } from '../../../localization';
import BaseButton from '../../actions/ui/BaseButton.vue';
import IconButton from '../../actions/ui/IconButton.vue';
import type { NotificationBarProps } from '../definitions/notificationBar';

const props = withDefaults(defineProps<NotificationBarProps>(), {
  visible: false,
  type: 'info',
  right: 20,
  position: 'fixed',
});
const emit = defineEmits<{ action: []; close: []; pauseChange: [paused: boolean] }>();
const { sharedComponentMessage } = useSharedComponentLocalization();
const icons = { success: CheckmarkIcon, info: InfoIcon, warning: ErrorCircleIcon, error: ErrorCircleIcon };
const slots = useSlots();
const closable = computed(() => props.type === 'warning' || props.type === 'error');
const hasActions = computed(() => slots.actions || props.actionLabel || closable.value);

// 鼠标离开但按钮仍有键盘焦点时继续暂停；同一条内切换按钮也不重启计时。
const hovered = ref(false);
const focused = ref(false);
watch(() => hovered.value || focused.value, paused => emit('pauseChange', paused));
</script>
