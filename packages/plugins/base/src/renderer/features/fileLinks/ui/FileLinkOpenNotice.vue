<script setup lang="ts">
/**
 * 点了文件名，Host 说不能直接打开：就近在文件下方说明原因，给“在{finder}中显示”。
 * 外壳和格子的弹出编辑器同一套表面类与落位（下方 4px，放不下翻到上方）。
 */
import {
  BaseButton,
  DROPDOWN_SURFACE_CLASSES,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import { LocateIcon } from '@linnya/renderer-ui/icons';
import { computed, ref, type CSSProperties } from 'vue';
import { useBasePopoverPress } from '../../../shared/orchestration/useBasePopoverPress';
import type { FileLinkOpenNotice } from '../definitions/fileLinks';

const props = defineProps<{ notice: FileLinkOpenNotice; revealLabel: string }>();
const emit = defineEmits<{ reveal: []; close: [] }>();

const panelRef = ref<HTMLDivElement | null>(null);
const { style } = useAnchoredPosition({
  anchor: computed(() => props.notice.anchorEl),
  floating: panelRef,
  open: computed(() => true),
  placement: computed(() => ({ side: 'bottom' as const, align: 'start' as const, gap: 4, padding: 8 })),
});
const panelStyle = computed<CSSProperties>(() => ({ ...style.value, zIndex: rendererUiOverlayLayer('popover') }));

useEscapeLayer({
  active: computed(() => true),
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    emit('close');
  },
});
useBasePopoverPress({ type: 'pointerdown', boundaries: () => [panelRef.value], onOutside: () => emit('close') });
</script>

<template>
  <Teleport to="body">
    <div
      ref="panelRef"
      :class="[DROPDOWN_SURFACE_CLASSES.root, DROPDOWN_SURFACE_CLASSES.panel, 'base-grid__floating-editor']"
      :style="panelStyle"
      data-floating-editor="true"
      data-file-open-notice="true"
    >
      <div class="base-grid__floating-editor-inner base-grid__floating-editor-inner--content">
        <div class="base-grid__popover-body file-open-notice" role="alert">
          <p class="file-open-notice__title">{{ notice.title }}</p>
          <p v-if="notice.body" class="file-open-notice__body">{{ notice.body }}</p>
          <div v-if="notice.canReveal" class="file-open-notice__actions">
            <BaseButton variant="secondary" size="sm" data-file-open-notice-reveal="true" @click="emit('reveal')">
              <template #icon><LocateIcon /></template>
              {{ revealLabel }}
            </BaseButton>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
