<script setup lang="ts">
/**
 * 每个文件的菜单。外壳和网格的行菜单（BaseGridRowMenu）一样：CustomSelect 手动模式、挂到 body、
 * 贴着“更多”按钮右沿 8px 弹出。选中项在点击处理里同步发出：打开、显示要借这次点击的手势。
 */
import {
  CustomSelect,
  DropdownTransition,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { computed, ref, type CSSProperties } from 'vue';
import type { FileLinkAction, FileLinkMenuItem } from '../definitions/fileLinks';

const props = defineProps<{
  anchorEl: HTMLElement | null;
  items: readonly FileLinkMenuItem[];
  menuLabel: string;
}>();

const emit = defineEmits<{
  select: [action: FileLinkAction];
  close: [];
}>();

const layerRef = ref<HTMLElement | null>(null);
const isOpen = computed(() => props.anchorEl !== null);
const { style } = useAnchoredPosition({
  anchor: computed(() => props.anchorEl),
  floating: layerRef,
  open: isOpen,
  placement: computed(() => ({ side: 'bottom' as const, align: 'end' as const, gap: 8, viewportMargin: 8 })),
});
const panelStyle = computed<CSSProperties>(() => ({ ...style.value, zIndex: rendererUiOverlayLayer('portalMenu') }));
const CLASS_NAMES = Object.freeze({ options: 'base-grid__action-menu-options' });

const options = computed<readonly CustomSelectOption<FileLinkAction>[]>(() =>
  props.items.map(item =>
    item.separator
      ? { isSeparator: true }
      : {
          value: item.action,
          text: item.text,
          ...(item.disabledReason ? { disabled: true, disabledReason: item.disabledReason } : {}),
          ...(item.danger ? { variant: 'danger' as const } : {}),
        }
  )
);

function onSelect(action: FileLinkAction | null): void {
  if (action) emit('select', action);
}

useEscapeLayer({
  active: isOpen,
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    emit('close');
  },
});
</script>

<template>
  <Teleport to="body">
    <DropdownTransition leave-only>
      <div
        v-if="anchorEl"
        ref="layerRef"
        class="base-grid__action-menu-layer"
        :style="panelStyle"
        data-file-link-menu="true"
        @contextmenu.prevent
      >
        <CustomSelect
          class="base-grid__action-menu"
          :model-value="null"
          :options="options"
          :manual-mode="true"
          :parent-is-open="isOpen"
          :external-trigger-ref="anchorEl"
          :restore-focus-on-close="false"
          semantic-role="menu"
          variant="minimal"
          :bordered="false"
          min-width="160px"
          :enable-keyboard-nav="true"
          :trigger-aria-label="menuLabel"
          :class-names="CLASS_NAMES"
          @update:model-value="onSelect"
          @close="emit('close')"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>
