<template>
  <div class="global-notifications" :style="{ right: `${right}px`, bottom: bottom === undefined ? undefined : `${bottom}px` }">
    <NotificationBar
      v-for="item in store.visible"
      :key="item.id"
      visible
      position="stack"
      :message="item.message"
      :type="item.type"
      :action-label="item.action?.label"
      @pause-change="store.setPaused(item.id, $event)"
      @close="store.hide(item.id)"
      @action="runAction(item)"
    />
  </div>
</template>

<script setup lang="ts">
import { NotificationBar } from '@linnya/renderer-ui';
import { computed } from 'vue';
import type { NotificationEntry } from '../definitions/notification';
import { useNotificationStore } from '../store/notificationStore';

const props = withDefaults(defineProps<{
  readonly reservedTrailingWidth?: number;
  readonly bottom?: number;
}>(), { reservedTrailingWidth: 0 });

const store = useNotificationStore();
const right = computed(() => 20 + props.reservedTrailingWidth);

function runAction(item: NotificationEntry) {
  // 先收起旧提示，重试同步报出同一个错误时应留下新的提示。
  store.hide(item.id);
  return item.action?.onClick();
}
</script>

<style scoped>
.global-notifications {
  position: fixed;
  bottom: 10px;
  left: var(--space-5);
  z-index: var(--linnya-ui-layer-status);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: flex-end;
  max-width: 400px;
  margin-left: auto;
  pointer-events: none;
  transition: right var(--duration-long) var(--ease-enter);
}
</style>
