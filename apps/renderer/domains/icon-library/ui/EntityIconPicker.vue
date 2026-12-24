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
            <h3 id="entity-icon-picker-icon-color-title" class="entity-icon-picker__color-title">
              {{ iconLibraryMessage(activeTab === 'text' ? 'iconLibrary.picker.textColor' : 'iconLibrary.picker.iconColor') }}
            </h3>
            <div
              class="entity-icon-picker__color-row"
              role="radiogroup"
              aria-labelledby="entity-icon-picker-icon-color-title"
              data-testid="entity-icon-colors"
            >
              <button
                v-for="hue in colorSwatches"
                :key="hue"
                type="button"
                role="radio"
                class="entity-icon-picker__color"
                :class="{ 'is-selected': effectiveIconHue === hue, 'is-on-solid': color.tone === 'solid' }"
                :style="iconColorStyle(hue)"
                :aria-checked="effectiveIconHue === hue"
                :aria-label="iconColorLabel(hue)"
                :data-linnya-tooltip="iconColorLabel(hue)"
                :data-color="hue"
                @click="selectIconColor(hue)"
              />
            </div>
          </section>

          <section class="entity-icon-picker__color-section">
            <h3 id="entity-icon-picker-background-color-title" class="entity-icon-picker__color-title">
              {{ iconLibraryMessage('iconLibrary.picker.backgroundColor') }}
            </h3>
            <div
              class="entity-icon-picker__background-grid"
              role="radiogroup"
              aria-labelledby="entity-icon-picker-background-color-title"
              data-testid="entity-icon-background-colors"
            >
              <div
                v-for="tone in backgroundTones"
                :key="tone"
                class="entity-icon-picker__background-row"
              >
                <button
                  v-for="hue in colorSwatches"
                  :key="hue"
                  type="button"
                  role="radio"
                  class="entity-icon-picker__background"
                  :class="{ 'is-selected': color.background === hue && color.tone === tone }"
                  :style="backgroundStyle(hue, tone)"
                  :aria-checked="color.background === hue && color.tone === tone"
                  :aria-label="backgroundLabel(hue, tone)"
                  :data-linnya-tooltip="backgroundLabel(hue, tone)"
                  :data-color="hue"
                  :data-tone="tone"
                  @click="selectBackground(hue, tone)"
                />
              </div>
            </div>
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
  containsWithControlledPopups,
  DropdownPanel,
  rendererUiOverlayLayer,
  SegmentedTabs,
  useAnchoredPosition,
  useEscapeLayer,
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

const colorSwatches = ENTITY_AVATAR_HUE_ORDER;
const backgroundTones = BACKGROUND_TONES;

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

function iconColorStyle(hue: CustomAgentHue): Record<string, string> {
  return { backgroundColor: entityAvatarGlyphVar(hue, props.color.tone) };
}

function backgroundStyle(hue: CustomAgentHue, tone: CustomAgentColorTone): Record<string, string> {
  return { backgroundColor: entityAvatarBackgroundVar(hue, tone) };
}

function selectIconColor(hue: CustomAgentHue): void {
  emit('update:color', { ...props.color, glyph: resolveIconColorSelection(props.color, hue) });
}

function selectBackground(hue: CustomAgentHue, tone: CustomAgentColorTone): void {
  emit('update:color', resolveBackgroundSelection(props.color, hue, tone));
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
