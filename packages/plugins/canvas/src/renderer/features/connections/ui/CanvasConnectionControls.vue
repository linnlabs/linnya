<template>
  <template v-if="anchors.length">
    <button
      v-for="anchor in anchors"
      :key="`${anchor.cardId}-${anchor.side}`"
      type="button"
      class="canvas-connection-anchor"
      :class="{
        'is-snap-target':
          preview?.snapped &&
          preview.targetId === anchor.cardId &&
          preview.targetSide === anchor.side,
      }"
      :style="pointStyle(anchor)"
      :data-side="anchor.side"
      :aria-label="t('canvas.connection.startFromSide', { side: t(`canvas.side.${anchor.side}`) })"
      :data-linnya-tooltip="t('canvas.connection.anchorTip')"
      @pointerdown.stop.prevent="
        editing.start({
          kind: 'create',
          event: $event,
          from: { kind: 'card', cardId: anchor.cardId, side: anchor.side },
          origin: anchor,
        })
      "
    >
      <span class="canvas-connection-anchor-hit" aria-hidden="true" />
    </button>
  </template>
  <FloatingToolbar
    v-if="edge && !menuOpen && !editing.state.label.value"
    ref="bar"
    :show="true"
    :position="barPosition"
    class="canvas-connection-bar"
    role="toolbar"
    :aria-label="t('canvas.connection.selected')"
    @pointerdown.stop
    @keydown.stop
  >
    <ToolbarGroup>
      <CanvasToolbarMenu
        :label="t('canvas.connection.styleMenu')"
        :options="styleOptions"
        :disabled="edge.locked"
        :show-selected-checkmark="true"
        min-width="150px"
        @select="setStyleOption"
      >
        <LineIcon
          :arrows="edge.direction === 'forward' ? 'end' : edge.direction"
          :dashed="edge.linePattern === 'dashed'"
        />
      </CanvasToolbarMenu>
      <CanvasColorPicker
        :label="t('canvas.connection.colorMenu')"
        :colors="paletteColors"
        kind="line"
        :model-value="edge.color"
        :disabled="edge.locked"
        @select="setColor"
      />
    </ToolbarGroup>
    <ToolbarGroup>
      <ToolbarButton
        class="canvas-toolbar-button"
        :label="t('canvas.connection.jumpFrom')"
        :data-linnya-tooltip="t('canvas.connection.jumpFrom')"
        @click="emit('locate', 'from')"
      >
        <ChevronIcon direction="left" />
      </ToolbarButton>
      <ToolbarButton
        class="canvas-toolbar-button"
        :label="t('canvas.connection.jumpTo')"
        :data-linnya-tooltip="t('canvas.connection.jumpTo')"
        @click="emit('locate', 'to')"
      >
        <ChevronIcon direction="right" />
      </ToolbarButton>
    </ToolbarGroup>
    <ToolbarGroup>
      <ToolbarButton
        class="canvas-toolbar-button"
        :label="t('canvas.connection.editLabelButton')"
        :disabled="edge.locked"
        @click="run(editing.beginLabel)"
      >
        <TagIcon />
      </ToolbarButton>
      <ToolbarButton
        class="canvas-toolbar-button"
        :label="t('canvas.connection.delete')"
        :disabled="edge.locked"
        @click="run(editing.remove)"
      >
        <DeleteIcon />
      </ToolbarButton>
      <CanvasToolbarMenu
        :label="t('canvas.connection.more')"
        :options="moreOptions"
        align="end"
        :arrow="false"
        @select="more"
      >
        <MoreIcon />
      </CanvasToolbarMenu>
    </ToolbarGroup>
  </FloatingToolbar>
  <template v-if="edge && geometry">
    <button
      v-if="!edge.locked"
      type="button"
      class="canvas-connection-endpoint"
      :style="pointStyle(geometry.from)"
      :aria-label="t('canvas.connection.moveStart')"
      @pointerdown.stop.prevent="
        editing.start({
          kind: 'reattach',
          event: $event,
          from: edge.to,
          origin: geometry.to,
          edge,
          field: 'from',
        })
      "
    />
    <button
      v-if="!edge.locked"
      type="button"
      class="canvas-connection-endpoint"
      :style="pointStyle(geometry.to)"
      :aria-label="t('canvas.connection.moveEnd')"
      @pointerdown.stop.prevent="
        editing.start({
          kind: 'reattach',
          event: $event,
          from: edge.from,
          origin: geometry.from,
          edge,
          field: 'to',
        })
      "
    />
    <InlineTextInput
      v-if="editing.state.label.value"
      class="canvas-connection-label-input"
      variant="floating"
      :style="pointStyle(geometry.midpoint)"
      :model-value="editing.state.label.value.value"
      :aria-label="t('canvas.connection.labelInput')"
      @update:model-value="editing.state.updateLabel"
      @commit="finishLabel"
      @cancel="cancelLabel"
    />
  </template>
  <svg v-if="preview" class="canvas-connection-preview" aria-hidden="true">
    <line
      :class="{ 'is-snapped': preview.snapped }"
      :x1="preview.from.x"
      :y1="preview.from.y"
      :x2="preview.to.x"
      :y2="preview.to.y"
    />
    <circle
      v-if="preview.snapped"
      class="canvas-connection-landing-dot"
      :cx="preview.to.x"
      :cy="preview.to.y"
      r="4.5"
    />
  </svg>
</template>
<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import {
  FloatingToolbar,
  InlineTextInput,
  ToolbarButton,
  ToolbarGroup,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { ChevronIcon, DeleteIcon, MoreIcon, TagIcon } from '@linnya/renderer-ui/icons';
import {
  CanvasColorPicker,
  CanvasToolbarMenu,
  canvasColorPalette,
  canvasMenuIcons,
} from '../../canvasChrome';
import { canvasText as t } from '../../localization';
import LineIcon from '../../../icon/LineIcon.vue';
import {
  CanvasEdgeSchema,
  CanvasColorSchema,
  type CanvasCamera,
  type CanvasCard,
  type CanvasPoint,
} from '@plugin/canvas/shared';
import type { createCanvasConnectionEditing } from '../orchestration/createCanvasConnectionEditing';
import { canvasConnectionAnchors } from '../functions/canvasConnectionAnchors';
const props = defineProps<{
  editing: ReturnType<typeof createCanvasConnectionEditing>;
  card: CanvasCard | null;
  camera: CanvasCamera;
  run: (action: () => Promise<unknown>) => Promise<void>;
  /** 右键菜单打开时收起连线浮条，与卡片选区浮条一致。 */
  menuOpen: boolean;
}>();
const emit = defineEmits<{ focusCanvas: []; locate: [which: 'from' | 'to'] }>();
const moreOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  {
    value: 'lock',
    text: t(edge.value?.locked ? 'canvas.connection.unlock' : 'canvas.connection.lock'),
  },
  { value: 'reverse', text: t('canvas.connection.reverse'), disabled: Boolean(edge.value?.locked) },
  { isSeparator: true },
  { value: 'from', text: t('canvas.connection.jumpFrom') },
  { value: 'to', text: t('canvas.connection.jumpTo') },
]);
const more = (value: string) => {
  const current = edge.value;
  if (!current) return;
  if (value === 'lock')
    void props.run(() => props.editing.patch(current, { locked: !current.locked }));
  else if (value === 'reverse') void props.run(props.editing.reverse);
  else if (value === 'from' || value === 'to') emit('locate', value);
};
const bar = ref<InstanceType<typeof FloatingToolbar> | null>(null),
  barSize = ref({ width: 720, height: 44 });
const observer = new ResizeObserver(entries => {
  const entry = entries[0];
  if (entry) barSize.value = { width: entry.target.clientWidth, height: entry.target.clientHeight };
});
const barElement = computed(() => bar.value?.element ?? null);
watch(barElement, value => {
  observer.disconnect();
  if (value) observer.observe(value);
});
onBeforeUnmount(() => observer.disconnect());
const edge = computed(() => props.editing.selected.value);
const anchors = computed(() => {
  if (props.camera.zoom < 0.3) return [];
  const target = props.editing.state.preview.value?.target;
  // 分区不提供连线起点：它是底，不是可连线的卡。
  const card = props.card?.type === 'section' ? null : props.card,
    cards: CanvasCard[] = card && !card.locked ? [card] : [];
  if (target && !cards.some(card => card.id === target.id)) cards.push(target);
  const inset = props.editing.anchorInset(props.camera.zoom);
  return cards.flatMap(card =>
    canvasConnectionAnchors(card, inset).map(anchor => ({ ...anchor, cardId: card.id }))
  );
});
const geometry = computed(() => {
  void props.camera;
  return props.editing.geometry();
});
const project = (point: CanvasPoint) => ({
  x: props.camera.x + point.x * props.camera.zoom,
  y: props.camera.y + point.y * props.camera.zoom,
});
const pointStyle = (point: CanvasPoint) => {
  const screen = project(point);
  return { left: `${screen.x}px`, top: `${screen.y}px` };
};
const barPosition = computed(() => {
  const shape = geometry.value,
    host = barElement.value?.parentElement;
  if (!shape || !host) return { top: 0, left: 0 };
  const point = props.editing.toolbarPosition({
    geometry: shape,
    camera: props.camera,
    size: barSize.value,
    viewport: { width: host.clientWidth, height: host.clientHeight },
  });
  return { left: point.x, top: point.y };
});
const preview = computed(() => {
  const value = props.editing.state.preview.value;
  return value
    ? {
        from: project(value.from),
        to: project(value.to),
        snapped: Boolean(value.snapped),
        targetId: value.target?.id ?? null,
        targetSide: value.targetSide ?? null,
      }
    : null;
});
const styleGroups = () =>
  [
    {
      label: t('canvas.connection.direction'),
      field: 'direction',
      items: [
        { value: 'none', text: t('canvas.connection.directionNone') },
        { value: 'forward', text: t('canvas.connection.directionForward') },
        { value: 'both', text: t('canvas.connection.directionBoth') },
      ],
    },
    {
      label: t('canvas.connection.shape'),
      field: 'lineStyle',
      items: [
        { value: 'curve', text: t('canvas.connection.curve') },
        { value: 'straight', text: t('canvas.connection.straight') },
      ],
    },
    {
      label: t('canvas.connection.stroke'),
      field: 'linePattern',
      items: [
        { value: 'solid', text: t('canvas.connection.solid') },
        { value: 'dashed', text: t('canvas.connection.dashed') },
      ],
    },
  ] as const;
/** 方向、线形、笔触合成一个分组菜单，每组各自标出当前值。 */
const styleOptions = computed<readonly CustomSelectOption<string>[]>(() => {
  const current = edge.value;
  return styleGroups().flatMap((group, index) => [
    ...(index ? [{ isSeparator: true }] : []),
    { isGroup: true, label: group.label },
    ...group.items.map(item => ({
      value: `${group.field}:${item.value}`,
      text: item.text,
      iconComponent: canvasMenuIcons[`${group.field}:${item.value}`],
      selected: current?.[group.field] === item.value,
    })),
  ]);
});
const paletteColors = computed(() => canvasColorPalette());
const patch = (value: Parameters<typeof props.editing.patch>[1]) =>
  props.run(async () => {
    const current = edge.value;
    if (current) await props.editing.patch(current, value);
  });
const setStyleOption = (option: string) => {
  const [field, value] = option.split(':');
  if (field === 'direction')
    void patch({ direction: CanvasEdgeSchema.shape.direction.parse(value) });
  else if (field === 'lineStyle')
    void patch({ lineStyle: CanvasEdgeSchema.shape.lineStyle.parse(value) });
  else if (field === 'linePattern')
    void patch({ linePattern: CanvasEdgeSchema.shape.linePattern.parse(value) });
};
const setColor = (value: string) => void patch({ color: CanvasColorSchema.parse(value) });
/** 回车或失焦都保存；只有焦点没被用户移到别处（回车、点画布）时才把焦点还给画布。 */
const finishLabel = () =>
  props.run(async () => {
    if (!(await props.editing.saveLabel())) return;
    const active = document.activeElement;
    if (!active || active === document.body) emit('focusCanvas');
  });
const cancelLabel = () => {
  props.editing.cancelLabel();
  emit('focusCanvas');
};
</script>
