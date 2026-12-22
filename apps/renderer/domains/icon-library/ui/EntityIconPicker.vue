<!--
  实体选图标浮层（Agent、项目等共用）。
  - 三页：内置 / 我的图标 / 文字；三页共用底部 8 色圆点（当前为多色 SVG 或位图时隐藏）；
  - 选中立刻反映到头像，不关闭浮层，方便继续试色；Esc 与点击外部关闭；
  - 支持按钮选文件或直接把 SVG/PNG/JPG/WebP 拖进浮层批量导入。
-->
<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="open"
      class="entity-icon-picker"
      :class="{ 'is-drag-over': isDragOver }"
      :style="floatingStyle"
      role="dialog"
      :aria-label="iconLibraryMessage('iconLibrary.picker.ariaLabel')"
      data-testid="entity-icon-picker"
      @dragenter.prevent="handleDragEnter"
      @dragover.prevent
      @dragleave="handleDragLeave"
      @drop.prevent="handleDrop"
    >
      <SegmentedTabs
        v-model="activeTab"
        :tabs="tabs"
        :aria-label="iconLibraryMessage('iconLibrary.picker.sourceTabsAria')"
        data-testid="entity-icon-picker-tabs"
      />

      <EntityIconBuiltinGrid
        v-if="activeTab === 'builtin'"
        :selected-builtin-id="icon.kind === 'builtin' ? icon.id : null"
        :color="color"
        @select="selectBuiltin"
      />

      <EntityIconCustomGrid
        v-else-if="activeTab === 'mine'"
        :items="collection.items.value"
        :loading="collection.loading.value"
        :selected-custom-id="icon.kind === 'custom' ? icon.iconId : null"
        :color="color"
        :error-message="combinedErrorMessage"
        @select="selectCustom"
        @rename="handleRename"
        @remove="handleRemove"
      />

      <EntityIconTextTab
        v-else
        :text="currentTextValue"
        @update:text="handleTextUpdate"
      />

      <div
        v-if="canTint"
        class="entity-icon-picker__colors"
        role="radiogroup"
        :aria-label="iconLibraryMessage('iconLibrary.picker.colorsAria')"
        data-testid="entity-icon-colors"
      >
        <button
          v-for="swatch in colorSwatches"
          :key="swatch"
          type="button"
          role="radio"
          class="entity-icon-picker__color"
          :class="[`entity-avatar--${swatch}`, { 'is-selected': swatch === color }]"
          :aria-checked="swatch === color"
          :aria-label="iconLibraryMessage(`iconLibrary.picker.color.${swatch}`)"
          :data-color="swatch"
          @click="emit('update:color', swatch)"
        />
      </div>

      <div v-if="activeTab === 'mine'" class="entity-icon-picker__footer">
        <input
          ref="fileInputRef"
          type="file"
          class="entity-icon-picker__file-input"
          multiple
          accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
          data-testid="entity-icon-file-input"
          @change="handleFileInputChange"
        />
        <BaseButton
          variant="secondary"
          size="sm"
          :disabled="collection.importing.value"
          data-testid="entity-icon-import"
          @click="openFilePicker"
        >
          <template #icon><AddIcon /></template>
          {{ collection.importing.value
            ? iconLibraryMessage('iconLibrary.picker.importing')
            : iconLibraryMessage('iconLibrary.picker.import') }}
        </BaseButton>
        <BaseButton
          variant="ghost"
          size="sm"
          data-testid="entity-icon-draw"
          @click="handleRequestDraw"
        >
          <template #icon><ChatIcon /></template>
          {{ iconLibraryMessage('iconLibrary.picker.drawWithAssistant') }}
        </BaseButton>
      </div>

      <div v-if="isDragOver" class="entity-icon-picker__drop-overlay" aria-hidden="true">
        <span>{{ iconLibraryMessage('iconLibrary.picker.dropHint') }}</span>
      </div>
    </DropdownPanel>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { formatStorageBytes } from '@app/localization';
import type { AgentIconId } from '@app/schemas/agent-icons';
import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';
import {
  BaseButton,
  containsWithControlledPopups,
  DropdownPanel,
  SegmentedTabs,
  useAnchoredPosition,
  useEscapeLayer,
  type SegmentedTabItem,
} from '@linnya/renderer-ui';
import { AddIcon, ChatIcon } from '@linnya/renderer-ui/icons';
import { ENTITY_AVATAR_COLOR_ORDER } from '../functions/iconSearch';
import {
  getCachedIconLibraryContent,
  iconLibraryContentRevision,
  readIconLibraryContent,
} from '../orchestration/iconLibraryContentCache';
import {
  useIconLibraryCollection,
  type IconImportFileSource,
} from '../orchestration/useIconLibraryCollection';
import EntityIconBuiltinGrid from './EntityIconBuiltinGrid.vue';
import EntityIconCustomGrid from './EntityIconCustomGrid.vue';
import EntityIconTextTab from './EntityIconTextTab.vue';
import { useIconLibraryLocalization } from './useIconLibraryLocalization';
import '../styles/entityIconPicker.css';

type PickerTabId = 'builtin' | 'mine' | 'text';

const props = defineProps<{
  readonly open: boolean;
  readonly anchor: HTMLElement | null;
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
}>();

const emit = defineEmits<{
  'update:icon': [icon: CustomAgentIcon | null];
  'update:color': [color: CustomAgentColor];
  'request-draw': [];
  close: [];
}>();

const { currentLocale, iconLibraryMessage } = useIconLibraryLocalization();

const panelRef = ref<{ readonly element: HTMLDivElement | null } | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const floatingElement = computed<HTMLElement | null>(() => panelRef.value?.element ?? null);
const activeTab = ref<PickerTabId>('builtin');
const isDragOver = ref(false);
let dragDepth = 0;

const colorSwatches = ENTITY_AVATAR_COLOR_ORDER;

const tabs = computed<readonly SegmentedTabItem[]>(() => [
  { id: 'builtin', label: iconLibraryMessage('iconLibrary.picker.tab.builtin') },
  { id: 'mine', label: iconLibraryMessage('iconLibrary.picker.tab.mine') },
  { id: 'text', label: iconLibraryMessage('iconLibrary.picker.tab.text') },
]);

const collection = useIconLibraryCollection({
  message: iconLibraryMessage,
  formatBytes: bytes => formatStorageBytes(bytes, currentLocale.value),
  getLocale: () => currentLocale.value,
});

const { style: floatingStyle } = useAnchoredPosition({
  anchor: () => props.anchor,
  floating: floatingElement,
  open: () => props.open,
  placement: { side: 'bottom', align: 'start', gap: 8, viewportMargin: 12 },
});

useEscapeLayer({
  active: () => props.open,
  onEscape: () => {
    emit('close');
  },
});

// ---- 当前选中自定义图标是否可着色（多色 SVG 和位图隐藏颜色行） ----

const resolvedCustomTintable = shallowRef<boolean | null>(null);
let tintReadSeq = 0;

watch(
  () => [props.icon, collection.items.value, iconLibraryContentRevision.value] as const,
  ([icon, items]) => {
    tintReadSeq += 1;
    const seq = tintReadSeq;
    if (icon.kind !== 'custom') {
      resolvedCustomTintable.value = null;
      return;
    }
    const listed = items.find(item => item.id === icon.iconId);
    if (listed) {
      resolvedCustomTintable.value = listed.tintable;
      return;
    }
    const cached = getCachedIconLibraryContent(icon.iconId);
    if (cached !== undefined) {
      resolvedCustomTintable.value = cached ? cached.tintable : null;
      return;
    }
    void readIconLibraryContent(icon.iconId).then((loaded) => {
      if (seq === tintReadSeq) {
        resolvedCustomTintable.value = loaded ? loaded.tintable : null;
      }
    });
  },
  { immediate: true },
);

const canTint = computed(() => {
  if (props.icon.kind !== 'custom') return true;
  // 读取前先保留颜色行，确认不可着色（多色 SVG 或位图）时隐藏。
  return resolvedCustomTintable.value !== false;
});

const currentTextValue = computed(() => (props.icon.kind === 'text' ? props.icon.text : ''));

const combinedErrorMessage = computed(() =>
  collection.importError.value || collection.actionError.value);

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
      activeTab.value = props.icon.kind === 'custom'
        ? 'mine'
        : props.icon.kind === 'text'
          ? 'text'
          : 'builtin';
      collection.clearErrors();
      collection.start();
      document.addEventListener('pointerdown', handlePointerDownOutside, true);
    } else {
      isDragOver.value = false;
      dragDepth = 0;
      collection.dispose();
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

function selectCustom(iconId: string): void {
  emit('update:icon', { kind: 'custom', iconId });
}

function handleTextUpdate(value: string): void {
  if (!value) {
    emit('update:icon', null);
    return;
  }
  emit('update:icon', { kind: 'text', text: value });
}

async function handleRename(payload: { readonly id: string; readonly name: string }): Promise<void> {
  await collection.renameIcon(payload.id, payload.name);
}

async function handleRemove(iconId: string): Promise<void> {
  await collection.removeIcon(iconId);
}

// ---- 文件选择与拖拽导入 ----

function toFileSources(fileList: FileList | readonly File[]): IconImportFileSource[] {
  return Array.from(fileList).map(file => ({
    name: file.name,
    readBytes: async () => new Uint8Array(await file.arrayBuffer()),
  }));
}

async function runImport(sources: readonly IconImportFileSource[]): Promise<void> {
  if (sources.length === 0) return;
  const outcome = await collection.importFiles(sources);
  if (outcome.imported.length > 0) {
    activeTab.value = 'mine';
    const lastImported = outcome.imported[outcome.imported.length - 1];
    if (lastImported) {
      emit('update:icon', { kind: 'custom', iconId: lastImported.id });
    }
  } else if (outcome.failures.length > 0) {
    activeTab.value = 'mine';
  }
}

function openFilePicker(): void {
  fileInputRef.value?.click();
}

function handleFileInputChange(event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.files || input.files.length === 0) return;
  const sources = toFileSources(input.files);
  input.value = '';
  void runImport(sources);
}

function handleDragEnter(event: DragEvent): void {
  if (!event.dataTransfer?.types.includes('Files')) return;
  dragDepth += 1;
  isDragOver.value = true;
}

function handleDragLeave(): void {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) isDragOver.value = false;
}

function handleDrop(event: DragEvent): void {
  dragDepth = 0;
  isDragOver.value = false;
  const files = event.dataTransfer?.files;
  if (!files || files.length === 0) return;
  void runImport(toFileSources(files));
}

function handleRequestDraw(): void {
  emit('close');
  emit('request-draw');
}
</script>
