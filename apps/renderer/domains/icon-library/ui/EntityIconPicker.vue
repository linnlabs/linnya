<!--
  实体选图标浮层（Agent、项目等共用）。
  - 三页：简约 / 手绘 / 文字。简约和文字页下方分别选图标（文字）颜色和背景颜色（浅/深），手绘页只选背景；
  - 选中立刻反映到头像，不关闭浮层，方便继续试色；Esc 与点击外部关闭。
-->
<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="open"
      class="entity-icon-picker"
      :style="floatingStyle"
      role="dialog"
      :aria-label="iconLibraryMessage('iconLibrary.picker.ariaLabel')"
      data-testid="entity-icon-picker"
    >
      <SegmentedTabs
        v-model="activeTab"
        :tabs="tabs"
        :aria-label="iconLibraryMessage('iconLibrary.picker.sourceTabsAria')"
        data-testid="entity-icon-picker-tabs"
      />

      <EntityIconPortraitTab
        v-if="activeTab === 'portrait'"
        :selected-portrait-id="icon.kind === 'portrait' ? icon.id : null"
        :background="portraitBackground"
        @select="selectPortrait"
        @update:background="selectPortraitBackground"
      />

      <template v-else>
        <EntityIconBuiltinGrid
          v-if="activeTab === 'builtin'"
          :selected-builtin-id="icon.kind === 'builtin' ? icon.id : null"
          :color="color"
          @select="selectBuiltin"
        />

        <EntityIconTextTab
          v-else
          :text="currentTextValue"
          @update:text="handleTextUpdate"
        />

        <div class="entity-icon-picker__color-sections">
          <section class="entity-icon-picker__color-section">
            <h3 class="entity-icon-picker__color-title">{{ iconColorTitle }}</h3>
            <ColorSwatchGrid
              class="entity-icon-picker__swatches"
              shape="round"
              :label="iconColorTitle"
              :options="iconColorOptions"
              :model-value="effectiveIconHue"
              data-testid="entity-icon-colors"
              @select="selectIconColor"
            />
          </section>

          <section class="entity-icon-picker__color-section">
            <h3 class="entity-icon-picker__color-title">
              {{ iconLibraryMessage('iconLibrary.picker.backgroundColor') }}
            </h3>
            <ColorSwatchGrid
              class="entity-icon-picker__swatches"
              :label="iconLibraryMessage('iconLibrary.picker.backgroundColor')"
              :options="backgroundOptions"
              :model-value="backgroundValue(color.background, color.tone)"
              data-testid="entity-icon-background-colors"
              @select="selectBackground"
            />
          </section>
        </div>
      </template>
    </DropdownPanel>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { AgentIconId, AgentPortraitId } from '@app/schemas/agent-icons';
import type {
  CustomAgentColor,
  CustomAgentColorTone,
  CustomAgentHue,
  CustomAgentIcon,
} from '@app/schemas/custom-agents';
import {
  ColorSwatchGrid,
  containsWithControlledPopups,
  DropdownPanel,
  rendererUiOverlayLayer,
  SegmentedTabs,
  useAnchoredPosition,
  useEscapeLayer,
  type ColorSwatchOption,
  type SegmentedTabItem,
} from '@linnya/renderer-ui';
import {
  ENTITY_AVATAR_HUE_ORDER,
  entityAvatarBackgroundVar,
  entityAvatarGlyphVar,
  resolveBackgroundSelection,
  resolveFollowGlyphHue,
  resolveIconColorSelection,
} from '../functions/entityAvatarColors';
import EntityIconBuiltinGrid from './EntityIconBuiltinGrid.vue';
import EntityIconPortraitTab from './EntityIconPortraitTab.vue';
import EntityIconTextTab from './EntityIconTextTab.vue';
import { useIconLibraryLocalization } from './useIconLibraryLocalization';
import '../styles/entityIconPicker.css';

type PickerTabId = CustomAgentIcon['kind'];

const BACKGROUND_TONES: readonly CustomAgentColorTone[] = ['soft', 'solid'];

const props = defineProps<{
  readonly open: boolean;
  readonly anchor: HTMLElement | null;
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
}>();

const emit = defineEmits<{
  'update:icon': [icon: CustomAgentIcon | null];
  'update:color': [color: CustomAgentColor];
  close: [];
}>();

const { iconLibraryMessage } = useIconLibraryLocalization();

const panelRef = ref<{ readonly element: HTMLDivElement | null } | null>(null);
const floatingElement = computed<HTMLElement | null>(() => panelRef.value?.element ?? null);
const activeTab = ref<PickerTabId>('builtin');
/** 还没选人物时也能先选背景；换到别的图标再换回来，背景沿用上次选的。 */
const portraitBackground = ref<CustomAgentHue | null>(null);

const effectiveIconHue = computed<CustomAgentHue>(() =>
  props.color.glyph ?? resolveFollowGlyphHue(props.color));

const tabs = computed<readonly SegmentedTabItem[]>(() => [
  { id: 'builtin', label: iconLibraryMessage('iconLibrary.picker.tab.builtin') },
  { id: 'portrait', label: iconLibraryMessage('iconLibrary.picker.tab.portrait') },
  { id: 'text', label: iconLibraryMessage('iconLibrary.picker.tab.text') },
]);

const { style: anchoredStyle } = useAnchoredPosition({
  anchor: () => props.anchor,
  floating: floatingElement,
  open: () => props.open,
  placement: { side: 'bottom', align: 'start', gap: 8, viewportMargin: 12 },
});

// 浮层挂在 body 上，常从设置窗这类弹窗里打开；层级与挂到 body 的菜单相同，才不会被弹窗盖住。
const floatingStyle = computed(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

useEscapeLayer({
  active: () => props.open,
  onEscape: () => {
    emit('close');
  },
});

const currentTextValue = computed(() => (props.icon.kind === 'text' ? props.icon.text : ''));

function iconColorLabel(hue: CustomAgentHue): string {
  if (props.color.tone === 'solid' && hue === 'gray') {
    return iconLibraryMessage('iconLibrary.picker.color.white');
  }
  return iconLibraryMessage(`iconLibrary.picker.color.${hue}`);
}

function backgroundLabel(hue: CustomAgentHue, tone: CustomAgentColorTone): string {
  return iconLibraryMessage(`iconLibrary.picker.background.${tone}.${hue}`);
}

const iconColorTitle = computed(() =>
  iconLibraryMessage(activeTab.value === 'text' ? 'iconLibrary.picker.textColor' : 'iconLibrary.picker.iconColor'));

const iconColorOptions = computed<readonly ColorSwatchOption[]>(() => ENTITY_AVATAR_HUE_ORDER.map(hue => ({
  value: hue,
  label: iconColorLabel(hue),
  color: entityAvatarGlyphVar(hue, props.color.tone),
})));

/** 一格背景同时定下色相和深浅，色板只认字符串，所以合成一个值。 */
function backgroundValue(hue: CustomAgentHue, tone: CustomAgentColorTone): string {
  return `${tone}:${hue}`;
}

const BACKGROUNDS = BACKGROUND_TONES.flatMap(tone =>
  ENTITY_AVATAR_HUE_ORDER.map(hue => ({ value: backgroundValue(hue, tone), hue, tone })));

/** 十六格由色板排成两行：上面浅色，下面深色。 */
const backgroundOptions = computed<readonly ColorSwatchOption[]>(() => BACKGROUNDS.map(({ value, hue, tone }) => ({
  value,
  label: backgroundLabel(hue, tone),
  color: entityAvatarBackgroundVar(hue, tone),
})));

function selectIconColor(value: string | null): void {
  const hue = ENTITY_AVATAR_HUE_ORDER.find(item => item === value);
  if (hue) emit('update:color', { ...props.color, glyph: resolveIconColorSelection(props.color, hue) });
}

function selectBackground(value: string | null): void {
  const selected = BACKGROUNDS.find(item => item.value === value);
  if (selected) emit('update:color', resolveBackgroundSelection(props.color, selected.hue, selected.tone));
}

// ---- 开关同步与外部点击关闭 ----

function handlePointerDownOutside(event: PointerEvent): void {
  if (!props.open) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (props.anchor?.contains(target)) return;
  const panel = floatingElement.value;
  if (panel && containsWithControlledPopups(panel, target)) return;
  emit('close');
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      activeTab.value = props.icon.kind;
      portraitBackground.value = props.icon.kind === 'portrait' ? props.icon.background : null;
      document.addEventListener('pointerdown', handlePointerDownOutside, true);
    } else {
      document.removeEventListener('pointerdown', handlePointerDownOutside, true);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handlePointerDownOutside, true);
});

// ---- 图标选择与编辑 ----

function selectBuiltin(iconId: AgentIconId): void {
  emit('update:icon', { kind: 'builtin', id: iconId });
}

function selectPortrait(portraitId: AgentPortraitId): void {
  emit('update:icon', { kind: 'portrait', id: portraitId, background: portraitBackground.value });
}

function selectPortraitBackground(background: CustomAgentHue | null): void {
  portraitBackground.value = background;
  if (props.icon.kind === 'portrait') emit('update:icon', { ...props.icon, background });
}

function handleTextUpdate(value: string): void {
  if (!value) {
    emit('update:icon', null);
    return;
  }
  emit('update:icon', { kind: 'text', text: value });
}
</script>
