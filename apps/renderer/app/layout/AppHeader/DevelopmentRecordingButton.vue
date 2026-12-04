<template>
  <HoverTooltip v-if="state" :text="label" placement="bottom">
    <IconButton
      class="development-recording-button"
      :data-recording-state="state"
      :label="label"
      :tooltip="false"
      :disabled="state === 'starting' || state === 'saving' || state === 'disconnected'"
      @click="control.toggle()"
    >
      <ClockIcon v-if="state === 'starting' || state === 'saving'" />
      <CheckmarkIcon v-else-if="state === 'saved'" />
      <InfoIcon v-else-if="state === 'failed' || state === 'disconnected'" />
      <ProgressCircleIcon v-else progress="empty" />
    </IconButton>
  </HoverTooltip>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { HoverTooltip, IconButton } from '@linnya/renderer-ui';
import { CheckmarkIcon, ClockIcon, InfoIcon, ProgressCircleIcon } from '@linnya/renderer-ui/icons';
import { useLayoutLocalization } from '../composables/useLayoutLocalization';
import type { DevelopmentRecordingControl, DevelopmentRecordingState } from '../../../../../src/shared/development-recording/definitions/recordingControl';

const props = defineProps<{ control: DevelopmentRecordingControl }>();
const state = ref<DevelopmentRecordingState>();
const { layoutMessage } = useLayoutLocalization();
const label = computed(() => state.value ? layoutMessage(`layout.header.recording.${state.value}`) : '');
let unsubscribe: (() => void) | undefined;
onMounted(() => { unsubscribe = props.control.onState(value => { state.value = value; }); });
onUnmounted(() => unsubscribe?.());
</script>

<style scoped>
.development-recording-button {
  -webkit-app-region: no-drag;
}
.development-recording-button[data-recording-state='recording'],
.development-recording-button[data-recording-state='recording']:hover,
.development-recording-button[data-recording-state='failed'] {
  color: var(--color-error-text);
}
/* 实心与空心即使没有颜色也能区分；不播放动画，避免指示器持续产生采集帧。 */
.development-recording-button[data-recording-state='recording'] :deep([data-icon='progress-circle']) {
  fill: currentColor;
}
</style>
