<template>
  <div class="stage-zoom-menu">
    <button
      ref="triggerRef"
      type="button"
      class="stage-zoom-menu__trigger"
      :class="{ 'stage-zoom-menu__trigger--open': open }"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
      :aria-label="stageZoomMessage('slides.stageZoom.menu.label')"
      :title="stageZoomMessage('slides.stageZoom.menu.label')"
      @click="open = !open"
    >
      <span class="stage-zoom-menu__value">{{ zoomPercent }}%</span>
      <ChevronIcon
        class="stage-zoom-menu__chevron"
        direction="down"
      />
    </button>
    <!-- 菜单移到 body，用共享定位：百分比按钮上方 8px、居中，入场从贴着按钮的下沿中点长出来，上方放不下翻到下方。 -->
    <Teleport to="body">
      <DropdownTransition leave-only>
        <div
          v-if="open"
          :id="menuId"
          ref="menuRef"
          class="stage-zoom-menu__panel"
          :style="menuStyle"
        >
          <CustomSelect
            :model-value="null"
            :options="options"
            :manual-mode="true"
            :parent-is-open="open"
            semantic-role="menu"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="triggerRef"
            :trigger-aria-label="stageZoomMessage('slides.stageZoom.menu.label')"
            min-width="128px"
            @update:model-value="select"
            @close="open = false"
          />
        </div>
      </DropdownTransition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { CustomSelect, DropdownTransition, useAnchoredPosition } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import type { StageZoomMenuAction, StageZoomMode } from '../definitions/stageZoomTypes';
import { buildStageZoomMenuOptions, resolveStageZoomMenuAction } from '../functions/stageZoomMenu';
import { useStageZoomLocalization } from './useStageZoomLocalization';

const props = defineProps<{
  zoomPercent: number;
  zoomMode: StageZoomMode;
}>();

const emit = defineEmits<{
  action: [action: StageZoomMenuAction];
}>();

const { stageZoomMessage } = useStageZoomLocalization();
const open = ref(false);
const triggerRef = ref<HTMLElement | null>(null);
const menuRef = ref<HTMLElement | null>(null);
const menuId = useId();
const { style: menuStyle } = useAnchoredPosition({
  anchor: triggerRef,
  floating: menuRef,
  open,
  placement: { side: 'top', align: 'center', gap: 8 },
});

const options = computed(() => buildStageZoomMenuOptions({
  zoomMode: props.zoomMode,
  zoomPercent: props.zoomPercent,
  fitLabel: stageZoomMessage('slides.stageZoom.fit'),
  formatPercent: percent => stageZoomMessage('slides.stageZoom.percent', { percent }),
}));

function select(value: string): void {
  open.value = false;
  const action = resolveStageZoomMenuAction(value);
  if (action) emit('action', action);
}
</script>
