<template>
  <FloatingToolbar
    ref="toolbar"
    :show="true"
    :position="position ?? { top: 0, left: 0 }"
    class="slides-element-property-toolbar"
    :style="{ visibility: position ? 'visible' : 'hidden', maxWidth: `${anchor.viewport.width - 16}px` }"
    role="group"
    :aria-label="message('slides.elementProperties.label')"
    @pointerdown.stop
    @mousedown="preserveCanvasFocus"
    @keydown="handleToolbarKeydown"
  >
    <ToolbarGroup v-if="ai">
      <ToolbarButton
        class="slides-element-property-toolbar__ai"
        data-property="ai"
        :label="message('slides.elementProperties.askAi')"
        @click="emit('ai')"
      >
        <LinnyaIcon class="slides-element-property-toolbar__icon" />
        <span>AI</span>
      </ToolbarButton>
    </ToolbarGroup>
    <span
      v-if="limitationMessage && !multiple"
      class="slides-element-property-toolbar__note"
      role="note"
    >{{ message(limitationMessage) }}</span>
    <template v-if="multiple">
      <ToolbarGroup>
        <span class="slides-element-property-toolbar__count">{{ message('slides.elementProperties.selectionCount', { count: selectionCount ?? 1 }) }}</span>
      </ToolbarGroup>
      <ToolbarGroup v-if="!readonly && arrangeable">
        <ToolbarButton
          v-for="item in SELECTION_ALIGNMENTS"
          :key="item.action"
          :data-arrange="item.action"
          :label="message(`slides.elementProperties.arrange.${item.action}`)"
          :disabled="busy"
          @click="emit('arrange', item.action)"
        >
          <AlignObjectsIcon
            :alignment="item.action"
            class="slides-element-property-toolbar__icon"
          />
        </ToolbarButton>
      </ToolbarGroup>
      <ToolbarGroup v-if="!readonly && arrangeable">
        <ToolbarButton
          v-for="item in SELECTION_DISTRIBUTIONS"
          :key="item.action"
          :data-arrange="item.action"
          :label="message(`slides.elementProperties.arrange.${item.action}`)"
          :disabled="busy || (selectionCount ?? 1) < 3"
          @click="emit('arrange', item.action)"
        >
          <DistributeIcon
            :direction="item.direction"
            class="slides-element-property-toolbar__icon"
          />
        </ToolbarButton>
      </ToolbarGroup>
    </template>
    <!-- 下拉都用共享的 ToolbarMenuButton：离按钮 8px、按实际落点从对应角长出、带箭头的会转，与 Markdown 和画布一致。
         菜单移到 body，文字编辑会话靠按钮的 aria-controls 认出它们属于工具条。 -->
    <ToolbarGroup v-if="canEditTextStyle">
      <!-- 字号是可输入的组合框，不是下拉按钮：输入框与箭头共用一个外框，列表对齐整个框，定位和动效仍用共享件。 -->
      <div
        ref="fontGroup"
        class="slides-element-property-toolbar__font"
      >
        <CustomNumberInput
          v-model="fontSize"
          variant="panel"
          :input-width="60"
          input-class="slides-element-property-toolbar__font-input"
          :aria-label="message('slides.elementProperties.fontSize')"
          :title="`${message('slides.elementProperties.fontSize')} (${SLIDES_MANUAL_FONT_SIZE_PT.min}–${SLIDES_MANUAL_FONT_SIZE_PT.max} pt)`"
          :min="SLIDES_MANUAL_FONT_SIZE_PT.min"
          :max="SLIDES_MANUAL_FONT_SIZE_PT.max"
          step="any"
          :placeholder="textStyle?.fontSizePt === null ? message('slides.elementProperties.mixed') : undefined"
          :disabled="busy"
          @change="commitNumber('fontSize')"
          @keydown.enter.prevent="commitNumber('fontSize')"
          @keydown.alt.down.stop.prevent="toggleFontMenu"
          @keydown.esc.stop.prevent="cancelNumber('fontSize', $event); closeFontMenu(false)"
        />
        <ToolbarButton
          ref="fontTrigger"
          class="slides-element-property-toolbar__font-trigger"
          data-property="fontSize"
          :label="message('slides.elementProperties.fontSize')"
          :active="fontMenuOpen"
          :aria-expanded="fontMenuOpen"
          :aria-controls="fontMenuOpen ? fontMenuId : undefined"
          aria-haspopup="listbox"
          :disabled="busy"
          @click="toggleFontMenu"
          @keydown.down.stop.prevent="toggleFontMenu"
        >
          <ChevronIcon
            direction="down"
            class="slides-element-property-toolbar__font-chevron"
          />
        </ToolbarButton>
      </div>
      <ToolbarButton
        v-for="style in emphasisStyles"
        :key="style.field"
        :data-property="style.field"
        :label="message(style.label)"
        :active="textStyle?.[style.field] === true"
        :aria-pressed="textStyle?.[style.field] === null ? 'mixed' : textStyle?.[style.field] === true"
        :disabled="busy"
        @click="submitTextStyle({ [style.field]: textStyle?.[style.field] !== true })"
      >
        <component
          :is="style.icon"
          class="slides-element-property-toolbar__icon"
        />
      </ToolbarButton>
      <ToolbarMenuButton
        v-if="!textSelection"
        data-property="alignment"
        :label="message('slides.elementProperties.alignment')"
        :options="alignmentOptions"
        :model-value="`text-align:${currentTextAlign}`"
        :disabled="busy"
        @select="selectMenuItem"
      >
        <TextAlignIcon
          class="slides-element-property-toolbar__icon"
          :alignment="currentTextAlign"
        />
      </ToolbarMenuButton>
      <ToolbarMenuButton
        v-if="!rangeColorUnavailable"
        data-property="text"
        :label="message('slides.elementProperties.textColor')"
        :disabled="busy"
      >
        <ToolbarColorSymbol
          kind="text"
          :color="currentTextColor ?? 'transparent'"
        />
        <template #panel="{ close }">
          <ElementColorControl
            class="slides-element-property-popover"
            :color="currentTextColor"
            kind="text"
            :label="message('slides.elementProperties.textColor')"
            :disabled="busy"
            @select="submitTextColor($event); close()"
          />
        </template>
      </ToolbarMenuButton>
    </ToolbarGroup>
    <ToolbarGroup v-if="canEditFill || canEditSize">
      <ToolbarMenuButton
        v-if="canEditFill"
        data-property="fill"
        :label="message('slides.elementProperties.fillColor')"
        :disabled="busy"
      >
        <ToolbarColorSymbol
          kind="background"
          :color="currentFillColor ?? 'transparent'"
        />
        <template #panel="{ close }">
          <ElementColorControl
            class="slides-element-property-popover"
            :color="currentFillColor"
            kind="fill"
            :label="message('slides.elementProperties.fillColor')"
            :disabled="busy"
            @select="submitFillColor($event); close()"
          />
        </template>
      </ToolbarMenuButton>
      <ToolbarMenuButton
        v-if="canEditSize"
        data-property="size"
        panel-inset="content"
        :label="message('slides.elementProperties.size')"
        :arrow="false"
        :disabled="busy"
      >
        <ResizeIcon class="slides-element-property-toolbar__icon" />
        <template #panel="{ close }">
          <div class="slides-element-property-popover slides-element-property-popover--fields">
            <label class="slides-element-property-popover__field">
              <span>{{ message('slides.elementProperties.width') }}</span>
              <CustomNumberInput
                v-model="width"
                variant="panel"
                :input-width="72"
                min="0.05"
                step="0.05"
                :disabled="busy"
                @change="commitNumber('width')"
                @keydown.enter.prevent="commitNumber('width')"
                @keydown.esc.stop.prevent="cancelNumber('width', $event); close()"
              />
            </label>
            <label class="slides-element-property-popover__field">
              <span>{{ message('slides.elementProperties.height') }}</span>
              <CustomNumberInput
                v-model="height"
                variant="panel"
                :input-width="72"
                min="0.05"
                step="0.05"
                :disabled="busy"
                @change="commitNumber('height')"
                @keydown.enter.prevent="commitNumber('height')"
                @keydown.esc.stop.prevent="cancelNumber('height', $event); close()"
              />
            </label>
            <span class="slides-element-property-popover__hint">{{ message('slides.elementProperties.sizeHint') }}</span>
          </div>
        </template>
      </ToolbarMenuButton>
    </ToolbarGroup>
    <slot
      v-if="!multiple && !readonly"
      name="object"
    />
    <ToolbarGroup v-if="!readonly && (showArrange || !multiple)">
      <ToolbarMenuButton
        v-if="showArrange"
        data-property="arrange"
        :label="message('slides.elementProperties.arrange')"
        :options="arrangeOptions"
        :arrow="false"
        :disabled="busy"
        @select="selectMenuItem"
      >
        <ArrangeIcon class="slides-element-property-toolbar__icon" />
      </ToolbarMenuButton>
      <ToolbarMenuButton
        data-property="more"
        :label="message('slides.elementProperties.more')"
        :options="moreOptions"
        :arrow="false"
        :disabled="busy"
        @select="selectMenuItem"
      >
        <MoreIcon
          direction="horizontal"
          class="slides-element-property-toolbar__icon"
        />
      </ToolbarMenuButton>
    </ToolbarGroup>
    <ToolbarGroup
      v-if="overflowMessage"
      class="slides-element-property-toolbar__overflow-group"
    >
      <span
        class="slides-element-property-toolbar__overflow"
        data-property="page-overflow"
        role="note"
        :title="overflowMessage"
      >
        <ErrorCircleIcon class="slides-element-property-toolbar__icon slides-element-property-toolbar__overflow-icon" />
        <span class="slides-element-property-toolbar__overflow-text">{{ overflowMessage }}</span>
      </span>
    </ToolbarGroup>
    <ToolbarGroup v-if="canDelete">
      <ToolbarButton
        type="button"
        data-property="delete"
        class="slides-element-property-toolbar__delete"
        :label="message(target.targetKind === 'frame' ? 'slides.elementProperties.deleteFrame' : 'slides.elementProperties.deleteElement')"
        :disabled="busy"
        @click="emit('delete-selected')"
      >
        <DeleteIcon class="slides-element-property-toolbar__icon" />
      </ToolbarButton>
    </ToolbarGroup>
  </FloatingToolbar>
  <!-- 字号列表移到 body：舞台的 contain/overflow 会让留在里面的 fixed 列表错位并被裁切。关闭时外层播共享退场。 -->
  <Teleport to="body">
    <DropdownTransition leave-only>
      <div
        v-if="fontMenuOpen"
        :id="fontMenuId"
        ref="fontMenu"
        class="slides-element-font-menu"
        :style="fontMenuStyle"
        @pointerdown.stop
        @keydown.stop
        @keydown.esc.stop.prevent="closeFontMenu(true)"
      >
        <CustomSelect
          :model-value="textStyle?.fontSizePt ?? undefined"
          :options="ELEMENT_FONT_SIZE_OPTIONS"
          manual-mode
          :external-trigger-ref="fontGroup"
          :trigger-aria-label="message('slides.elementProperties.fontSize')"
          options-max-height="240px"
          :class-names="{ options: 'slides-element-font-menu__options' }"
          @update:model-value="selectFontSize"
          @close="closeFontMenu(false)"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, toRef, useId, watch } from 'vue';
import {
  CustomNumberInput, CustomSelect, DropdownTransition, FloatingToolbar, ToolbarButton, ToolbarColorSymbol, ToolbarGroup, ToolbarMenuButton, useAnchoredPosition,
} from '@linnya/renderer-ui';
import {
  AlignObjectsIcon, ArrangeIcon, BoldIcon, ChevronIcon, DeleteIcon, DistributeIcon, ErrorCircleIcon, ItalicIcon, LinnyaIcon, MoreIcon, ResizeIcon,
  TextAlignIcon, UnderlineIcon,
} from '@linnya/renderer-ui/icons';
import { arrangeMenu, moreMenu, textAlignmentMenu } from '../functions/elementPropertyMenus';
import { SLIDES_MANUAL_FONT_SIZE_PT, type SlidesTextSelectionStyle, type SlidesTextStylePatch } from '@plugin/slides/shared/authoringEditing';
import type { ManualEditableTarget } from '../../manualEditing/selection';
import { readEditingLimitation } from '../functions/readEditingLimitation';
import { formatTextPageOverflowMessage, readTextPageOverflow, type SlidePageSize } from '../functions/readTextPageOverflow';
import { preserveCanvasFocus } from '../../editingInteraction';
import type { ElementPropertyAnchor } from '../definitions/elementPropertyToolbar';
import type { ElementArrangement, ElementLayerAvailability, ElementLayerDirection, ElementPropertyMenuValue, ElementPropertyOperation } from '../definitions/elementPropertyTypes';
import { ELEMENT_FONT_SIZE_OPTIONS } from '../definitions/fontSizeOptions';
import { useElementPropertyFields } from '../orchestration/useElementPropertyFields';
import { useElementPropertyToolbar } from '../orchestration/useElementPropertyToolbar';
import { useElementPropertyLocalization } from './useElementPropertyLocalization';
import ElementColorControl from './ElementColorControl.vue';

const props = defineProps<{
  target: ManualEditableTarget;
  anchor: ElementPropertyAnchor;
  busy?: boolean;
  textSelection?: SlidesTextSelectionStyle;
  rangeColorUnavailable?: boolean;
  /** 选中对象可以交给 AI 时显示入口。 */
  ai?: boolean;
  /** 文稿暂时不能手动写入：只保留 AI 入口。 */
  readonly?: boolean;
  /** 多选时 target 是选区外框，浮条换成选区对齐、分布、更多与删除。 */
  selectionCount?: number;
  /** 所有选中对象都能移动时才提供排列。 */
  arrangeable?: boolean;
  /** 单选时的同级图层可用方向；null 表示不提供图层动作。 */
  layer?: ElementLayerAvailability | null;
  canCopy?: boolean;
  /** 当前幻灯片物理尺寸（英寸）；单选文字框超出页面时据此提示。 */
  pageSize?: SlidePageSize | null;
}>();
const emit = defineEmits<{ submit: [operation: ElementPropertyOperation]; 'delete-selected': []; 'text-style': [patch: SlidesTextStylePatch]; ai: [];
  arrange: [action: ElementArrangement]; layer: [direction: ElementLayerDirection]; copy: []; duplicate: [] }>();
defineSlots<{ object?(): unknown }>();
const SELECTION_ALIGNMENTS = [
  { action: 'left' }, { action: 'center' }, { action: 'right' }, { action: 'top' }, { action: 'middle' }, { action: 'bottom' },
] as const;
const SELECTION_DISTRIBUTIONS = [
  { action: 'distributeX', direction: 'horizontal' }, { action: 'distributeY', direction: 'vertical' },
] as const;
const { elementPropertyMessage: message } = useElementPropertyLocalization();
const toolbar = ref<InstanceType<typeof FloatingToolbar> | null>(null);
const toolbarElement = computed(() => toolbar.value?.element ?? null);
const fontGroup = ref<HTMLDivElement | null>(null);
const fontMenu = ref<HTMLDivElement | null>(null);
const fontMenuOpen = ref(false);
const fontMenuId = useId();
const { position, handleToolbarKeydown } = useElementPropertyToolbar({
  deleteSelected: () => emit('delete-selected'),
  anchor: toRef(props, 'anchor'),
  toolbarElement,
});
// 与工具条下拉同一条规则：离触发框 8px、左边对齐，下方放不下翻到上方；入场变量随定位一起写上。
const { style: fontMenuStyle } = useAnchoredPosition({
  anchor: fontGroup,
  floating: fontMenu,
  open: fontMenuOpen,
  placement: { side: 'bottom', align: 'start', gap: 8 },
});
const { textStyle, fontSize, width, height, commitNumber, cancelNumber, submitTextColor, submitFillColor, submitTextStyle } = useElementPropertyFields({
  textSelection: toRef(props, 'textSelection'), submitTextSelection: patch => emit('text-style', patch),
  target: toRef(props, 'target'), busy: computed(() => props.busy === true), submit: operation => emit('submit', operation),
});
const emphasisStyles = [
  { field: 'bold', label: 'slides.elementProperties.bold', icon: BoldIcon },
  { field: 'italic', label: 'slides.elementProperties.italic', icon: ItalicIcon },
  { field: 'underline', label: 'slides.elementProperties.underline', icon: UnderlineIcon },
] as const;
const limitationMessage = computed(() => readEditingLimitation(props.target));
const multiple = computed(() => (props.selectionCount ?? 1) > 1);
const overflowMessage = computed(() => {
  if (props.readonly || multiple.value || props.textSelection !== undefined || !props.pageSize) return null;
  const overflow = readTextPageOverflow(props.target, props.pageSize);
  return overflow ? formatTextPageOverflowMessage(overflow, message) : null;
});
const currentTextAlign = computed(() => props.target.textEditing?.textAlign === 'center' ? 'center'
  : props.target.textEditing?.textAlign === 'right' ? 'right' : 'left');
const canEditTextStyle = computed(() => !props.readonly && !multiple.value && (props.textSelection !== undefined || props.target.capabilities.includes('set_text_style')));
const canEditFill = computed(() => !props.readonly && !multiple.value && props.textSelection === undefined && props.target.capabilities.includes('set_fill_color'));
const canEditSize = computed(() => !props.readonly && !multiple.value && props.textSelection === undefined && props.target.capabilities.includes('set_visual_size'));
const showArrange = computed(() => props.textSelection === undefined && !multiple.value && props.arrangeable === true);
const alignmentOptions = computed(() => textAlignmentMenu(message));
const arrangeOptions = computed(() => arrangeMenu(message, props.layer ?? null));
const moreOptions = computed(() => moreMenu(message, props.canCopy === true));
function selectMenuItem(value: ElementPropertyMenuValue): void {
  if (value === 'copy') { emit('copy'); return; }
  if (value === 'duplicate') { emit('duplicate'); return; }
  const [kind, detail] = value.split(':');
  if (kind === 'text-align' && (detail === 'left' || detail === 'center' || detail === 'right')) submitTextStyle({ align: detail });
  else if (kind === 'layer' && (detail === 'front' || detail === 'forward' || detail === 'backward' || detail === 'back')) emit('layer', detail);
  else if (kind === 'arrange' && isArrangement(detail)) emit('arrange', detail);
}
function isArrangement(value: string | undefined): value is ElementArrangement {
  return SELECTION_ALIGNMENTS.some(item => item.action === value) || SELECTION_DISTRIBUTIONS.some(item => item.action === value);
}
const canDelete = computed(() => !props.readonly && props.textSelection === undefined && props.target.capabilities.includes('delete'));
const currentTextColor = computed(() => textStyle.value?.color ?? null);
const currentFillColor = computed(() => props.target.fill?.kind === 'solid' ? props.target.fill.color : null);
function toggleFontMenu(): void {
  fontMenuOpen.value = !fontMenuOpen.value;
}
function closeFontMenu(returnFocus: boolean): void {
  fontMenuOpen.value = false;
  if (returnFocus) fontGroup.value?.querySelector<HTMLButtonElement>('[data-property="fontSize"]')?.focus({ preventScroll: true });
}
function selectFontSize(value: number): void {
  fontSize.value = value;
  commitNumber('fontSize');
  closeFontMenu(true);
}
// 选区移出可见区域时浮条隐藏，挂在它上面的字号列表一起收起。
watch(position, value => { if (!value) closeFontMenu(false); });
</script>
