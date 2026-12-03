<template>
  <div class="number-spin-buttons">
    <button
      type="button"
      class="spin-btn up"
      :disabled="isStepUpDisabled"
      :tabindex="tabIndex"
      :aria-label="resolvedUpAriaLabel"
      @click.stop.prevent="$emit('step-up')"
      @mousedown.left="startSpin('up')"
      @mouseup="stopSpin"
      @mouseleave="stopSpin"
    >
      <ChevronIcon direction="up" />
    </button>
    <button
      type="button"
      class="spin-btn down"
      :disabled="isStepDownDisabled"
      :tabindex="tabIndex"
      :aria-label="resolvedDownAriaLabel"
      @click.stop.prevent="$emit('step-down')"
      @mousedown.left="startSpin('down')"
      @mouseup="stopSpin"
      @mouseleave="stopSpin"
    >
      <ChevronIcon direction="down" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { useSharedComponentLocalization } from '@linnya/renderer-ui/localization';
import { useRepeatingTimer, useTimer } from '../../scheduling';

const props = withDefaults(defineProps<{
  readonly isStepUpDisabled?: boolean;
  readonly isStepDownDisabled?: boolean;
  readonly tabIndex?: number;
  readonly upAriaLabel?: string;
  readonly downAriaLabel?: string;
}>(), {
  isStepUpDisabled: false,
  isStepDownDisabled: false,
  tabIndex: -1,
  upAriaLabel: '',
  downAriaLabel: '',
});

const emit = defineEmits<{
  'step-up': [];
  'step-down': [];
}>();
const { sharedComponentMessage } = useSharedComponentLocalization();
const resolvedUpAriaLabel = computed(() => (
  props.upAriaLabel || sharedComponentMessage('shared.numberSpin.stepUp')
));
const resolvedDownAriaLabel = computed(() => (
  props.downAriaLabel || sharedComponentMessage('shared.numberSpin.stepDown')
));

/** 按住多久才开始连续步进；短于它的按压只算一次点击。 */
const HOLD_BEFORE_REPEAT_MS = 300;
const REPEAT_INTERVAL_MS = 50;

// 按住期间所在的面板可能被关掉（Esc、外部点击），组件卸载时计时一并取消，不再向调用方发步进。
const holdTimer = useTimer();
const repeatTimer = useRepeatingTimer();

const startSpin = (direction: 'up' | 'down'): void => {
  stopSpin();
  holdTimer.start(() => {
    repeatTimer.start(() => {
      if (direction === 'up' && props.isStepUpDisabled) {
        stopSpin();
        return;
      }
      if (direction === 'down' && props.isStepDownDisabled) {
        stopSpin();
        return;
      }
      if (direction === 'up') {
        emit('step-up');
      } else {
        emit('step-down');
      }
    }, REPEAT_INTERVAL_MS);
  }, HOLD_BEFORE_REPEAT_MS);
};

const stopSpin = (): void => {
  holdTimer.cancel();
  repeatTimer.stop();
};
</script>
