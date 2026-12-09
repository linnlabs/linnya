<template>
  <div
    class="stage-zoom-controls"
    role="group"
    :aria-label="stageZoomMessage('slides.stageZoom.label')"
  >
    <IconButton
      size="md"
      class="stage-zoom-controls__out"
      :label="stageZoomMessage('slides.stageZoom.zoomOut')"
      :disabled="zoomPercent <= STAGE_ZOOM_PERCENT_MIN"
      @click="emit('setPercent', zoomPercent - STAGE_ZOOM_PERCENT_STEP)"
    >
      <SubtractIcon />
    </IconButton>
    <CustomSlider
      class="stage-zoom-controls__slider"
      variant="compact"
      :min="STAGE_ZOOM_PERCENT_MIN"
      :max="STAGE_ZOOM_PERCENT_MAX"
      :step="STAGE_ZOOM_PERCENT_SLIDER_STEP"
      :model-value="zoomPercent"
      :aria-label="stageZoomMessage('slides.stageZoom.slider')"
      @update:model-value="emit('setPercent', $event)"
    />
    <IconButton
      size="md"
      class="stage-zoom-controls__in"
      :label="stageZoomMessage('slides.stageZoom.zoomIn')"
      :disabled="zoomPercent >= STAGE_ZOOM_PERCENT_MAX"
      @click="emit('setPercent', zoomPercent + STAGE_ZOOM_PERCENT_STEP)"
    >
      <AddIcon />
    </IconButton>
    <!-- 底栏贴着窗口下沿，下方放不下，共享定位把菜单翻到按钮上方，从靠按钮的右下角长出来。 -->
    <ToolbarMenuButton
      class="stage-zoom-controls__menu"
      :label="stageZoomMessage('slides.stageZoom.menu.label')"
      :options="menuOptions"
      min-width="128px"
      align="end"
      @select="selectMenuOption"
    >
      <span class="stage-zoom-controls__value">{{ zoomPercent }}%</span>
    </ToolbarMenuButton>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CustomSlider, IconButton, ToolbarMenuButton } from '@linnya/renderer-ui';
import { AddIcon, SubtractIcon } from '@linnya/renderer-ui/icons';
import type { StageZoomMenuAction, StageZoomMode } from '../definitions/stageZoomTypes';
import { buildStageZoomMenuOptions, resolveStageZoomMenuAction } from '../functions/stageZoomMenu';
import {
  STAGE_ZOOM_PERCENT_MAX,
  STAGE_ZOOM_PERCENT_MIN,
  STAGE_ZOOM_PERCENT_SLIDER_STEP,
  STAGE_ZOOM_PERCENT_STEP,
} from '../functions/stageZoomPercent';
import { useStageZoomLocalization } from './useStageZoomLocalization';

const props = defineProps<{
  zoomPercent: number;
  zoomMode: StageZoomMode;
}>();

/** 只发出目标百分比与菜单动作；夹取和写入 UI store 由调用方负责。 */
const emit = defineEmits<{
  setPercent: [percent: number];
  action: [action: StageZoomMenuAction];
}>();

const { stageZoomMessage } = useStageZoomLocalization();

const menuOptions = computed(() => buildStageZoomMenuOptions({
  zoomMode: props.zoomMode,
  zoomPercent: props.zoomPercent,
  fitLabel: stageZoomMessage('slides.stageZoom.fit'),
  formatPercent: percent => stageZoomMessage('slides.stageZoom.percent', { percent }),
}));

function selectMenuOption(value: string): void {
  const action = resolveStageZoomMenuAction(value);
  if (action) emit('action', action);
}
</script>
