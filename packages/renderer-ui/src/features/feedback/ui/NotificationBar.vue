<template>
  <Transition name="notification-fade">
    <div
      v-if="visible"
      class="notification-bar"
      :class="[
        `notification-type-${type}`,
        {
          'notification-bar--container': position === 'container',
          'notification-bar--has-actions': hasActions,
        },
      ]"
      :style="{ right: `${right}px`, bottom: bottom === undefined ? undefined : `${bottom}px` }"
      :role="type === 'error' ? 'alert' : 'status'"
      :aria-live="type === 'error' ? 'assertive' : 'polite'"
    >
      <div class="notification-icon" aria-hidden="true">
        <span v-if="type === 'success'">✓</span>
        <span v-else-if="type === 'error'">✕</span>
        <span v-else-if="type === 'info'">ℹ</span>
        <span v-else-if="type === 'warning'">⚠</span>
      </div>
      <div class="notification-content">
        {{ message }}
      </div>
      <div v-if="hasActions" class="notification-actions">
        <slot name="actions" />
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, useSlots } from 'vue';
import type { NotificationBarProps } from '../definitions/notificationBar';

withDefaults(defineProps<NotificationBarProps>(), {
  visible: false,
  type: 'info',
  right: 20,
  bottom: undefined,
  position: 'fixed',
});

const slots = useSlots();
const hasActions = computed(() => Boolean(slots.actions));
</script>
