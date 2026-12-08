<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import {
  BaseButton,
  CustomTextInput,
  IconButton,
  ImagePreviewModal,
} from '@linnya/renderer-ui';
import { AddIcon, CheckmarkIcon, DeleteIcon, ImageIcon, SearchIcon } from '@linnya/renderer-ui/icons';
import { computed, ref, shallowRef, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../../definitions/gridMessages';
import type { BaseGridImageAssetCandidate, BaseGridTableSource } from '../../definitions/gridTypes';
import type { GridEditCommitReason, GridEditSession } from '../../functions/cellEditors';
import {
  appendAssetsToValue,
  parseAssetsValue,
  removeAssetFromValue,
  selectAssetInValue,
} from '../../functions/cellValueParsing';
import {
  extractImageFilesFromDataTransfer,
  hasImageFilesInDataTransfer,
} from '../../functions/gridImageFiles';

const props = withDefaults(
  defineProps<{
    session: GridEditSession;
    table: BaseGridTableSource;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  commitValue: [value: JsonValue, reason: GridEditCommitReason];
  cancel: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const parsedAssets = computed(() => parseAssetsValue(props.session.draftValue));
const imageLibraryQuery = ref('');
const imageLibraryItems = ref<readonly BaseGridImageAssetCandidate[]>([]);
const imageLibraryLoading = ref(false);
const hasAnyProjectImages = ref(false);
const imagePicking = ref(false);
const isDragOver = shallowRef(false);
const manualAssetIdDraft = ref('');
const previewImage = shallowRef<{
  readonly src: string;
  readonly alt: string;
  readonly sourceElement: HTMLElement | null;
} | null>(null);
let imageLibraryGen = 0;

function openPreview(assetId: string, event: MouseEvent): void {
  const url = props.table.resolveAssetUrl?.(assetId);
  if (!url) return;
  const sourceElement = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  previewImage.value = {
    src: url,
    alt: tGrid('base.grid.image.thumbnailAlt', { id: assetId }),
    sourceElement,
  };
}

async function uploadDroppedOrPastedFiles(files: readonly File[]): Promise<void> {
  if (props.session.submitting || imagePicking.value || files.length === 0) return;
  if (!props.table.uploadImageFiles) return;
  imagePicking.value = true;
  try {
    const uploaded = await props.table.uploadImageFiles({
      containerId: props.table.containerId,
      rowId: props.session.rowId,
      columnId: props.session.columnId,
      files,
    });
    if (uploaded && uploaded.length > 0) {
      appendAndCommitAssets(uploaded);
    }
  } finally {
    imagePicking.value = false;
  }
}

function onPopoverPaste(event: ClipboardEvent): void {
  const files = extractImageFilesFromDataTransfer(event.clipboardData);
  if (files.length === 0 || !props.table.uploadImageFiles) return;
  event.preventDefault();
  void uploadDroppedOrPastedFiles(files);
}

function onPopoverDragOver(event: DragEvent): void {
  if (!props.table.uploadImageFiles || !hasImageFilesInDataTransfer(event.dataTransfer)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  isDragOver.value = true;
}

function onPopoverDragLeave(): void {
  isDragOver.value = false;
}

function onPopoverDrop(event: DragEvent): void {
  isDragOver.value = false;
  if (!props.table.uploadImageFiles) return;
  const files = extractImageFilesFromDataTransfer(event.dataTransfer);
  if (files.length === 0) return;
  event.preventDefault();
  void uploadDroppedOrPastedFiles(files);
}

async function loadProjectImages(query: string): Promise<void> {
  if (!props.table.listProjectImageAssets) return;
  const myGen = ++imageLibraryGen;
  imageLibraryLoading.value = true;
  try {
    const items = await props.table.listProjectImageAssets({
      containerId: props.table.containerId,
      query,
    });
    if (myGen === imageLibraryGen) {
      imageLibraryItems.value = items;
      if (!query.trim()) {
        hasAnyProjectImages.value = items.length > 0;
      } else if (items.length > 0) {
        hasAnyProjectImages.value = true;
      }
    }
  } finally {
    if (myGen === imageLibraryGen) imageLibraryLoading.value = false;
  }
}

watch(
  imageLibraryQuery,
  query => {
    if (props.table.listProjectImageAssets) {
      void loadProjectImages(query);
    }
  },
  { immediate: true }
);

function handleRemoveAsset(assetId: string): void {
  if (props.session.submitting) return;
  const next = removeAssetFromValue(parsedAssets.value, assetId);
  emit('commitValue', next, 'enter');
}

function handleSelectCoverAsset(assetId: string): void {
  if (props.session.submitting) return;
  const next = selectAssetInValue(parsedAssets.value, assetId);
  if (next !== null) emit('commitValue', next, 'enter');
}

function appendAndCommitAssets(assetIds: readonly string[]): void {
  if (props.session.submitting || assetIds.length === 0) return;
  const next = appendAssetsToValue(parsedAssets.value, assetIds);
  if (next !== null) emit('commitValue', next, 'enter');
}

async function handlePickLocalImages(): Promise<void> {
  if (props.session.submitting || imagePicking.value || !props.table.pickImageAssets) return;
  imagePicking.value = true;
  try {
    const picked = await props.table.pickImageAssets({
      containerId: props.table.containerId,
      rowId: props.session.rowId,
      columnId: props.session.columnId,
      existingAssetIds: parsedAssets.value?.assetIds ?? [],
    });
    if (picked && picked.length > 0) {
      appendAndCommitAssets(picked);
    }
  } finally {
    imagePicking.value = false;
  }
}

function handleAddManualAssetId(): void {
  const trimmed = manualAssetIdDraft.value.trim();
  if (!trimmed) return;
  manualAssetIdDraft.value = '';
  appendAndCommitAssets([trimmed]);
}

function onManualAssetKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    handleAddManualAssetId();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  }
}
const hasCellImages = computed(() => Boolean(parsedAssets.value && parsedAssets.value.assetIds.length > 0));
const showImageLibrarySection = computed(
  () =>
    Boolean(props.table.listProjectImageAssets) &&
    (hasAnyProjectImages.value || imageLibraryQuery.value.trim().length > 0)
);
const showLibraryNoMatch = computed(
  () =>
    showImageLibrarySection.value &&
    !imageLibraryLoading.value &&
    imageLibraryItems.value.length === 0 &&
    imageLibraryQuery.value.trim().length > 0
);
const showCellEmptyState = computed(() => !hasCellImages.value && !showLibraryNoMatch.value);
</script>

<template>
  <div
    class="base-grid__popover-body"
    :class="{ 'base-grid__popover-body--drop-active': isDragOver }"
    data-editor-type="image"
    @paste="onPopoverPaste"
    @dragover="onPopoverDragOver"
    @dragleave="onPopoverDragLeave"
    @drop="onPopoverDrop"
  >
    <div v-if="showCellEmptyState" class="base-grid__popover-empty">
      {{ tGrid('base.grid.image.empty') }}
    </div>
    <div v-else-if="hasCellImages && parsedAssets" class="base-grid__image-popover-list">
      <div
        v-for="assetId in parsedAssets.assetIds"
        :key="assetId"
        class="base-grid__image-popover-item"
        :data-image-item-id="assetId"
      >
        <button
          v-if="table.resolveAssetUrl?.(assetId)"
          type="button"
          class="base-grid__thumb base-grid__thumb--lg base-grid__thumb--clickable"
          data-image-preview-trigger="true"
          :aria-label="tGrid('base.grid.image.previewAria', { id: assetId })"
          @click.stop="openPreview(assetId, $event)"
        >
          <img
            class="base-grid__thumb-img"
            :src="table.resolveAssetUrl?.(assetId) ?? ''"
            :alt="tGrid('base.grid.image.thumbnailAlt', { id: assetId })"
          />
        </button>
        <span v-else class="base-grid__thumb base-grid__thumb--lg">
          <ImageIcon class="base-grid__thumb-fallback" />
        </span>
        <span class="base-grid__image-popover-id">{{ assetId }}</span>
        <BaseButton
          size="sm"
          :variant="parsedAssets.selectedAssetId === assetId ? 'secondary' : 'ghost'"
          :disabled="session.submitting || parsedAssets.selectedAssetId === assetId"
          @click="handleSelectCoverAsset(assetId)"
        >
          {{
            parsedAssets.selectedAssetId === assetId
              ? tGrid('base.grid.image.selected')
              : tGrid('base.grid.image.setSelected')
          }}
        </BaseButton>
        <IconButton
          size="xs"
          variant="ghost"
          tone="danger"
          :disabled="session.submitting"
          :label="tGrid('base.grid.image.removeAria', { id: assetId })"
          :data-image-remove="assetId"
          @click="handleRemoveAsset(assetId)"
        >
          <DeleteIcon />
        </IconButton>
      </div>
    </div>

    <div
      v-if="table.pickImageAssets"
      class="base-grid__popover-footer"
      :class="{ 'base-grid__popover-footer--bare': !hasCellImages }"
    >
      <BaseButton
        variant="secondary"
        size="sm"
        :disabled="session.submitting || imagePicking"
        data-image-pick="true"
        @click="handlePickLocalImages"
      >
        <template #icon><AddIcon /></template>
        {{ tGrid('base.grid.image.pickLocal') }}
      </BaseButton>
    </div>

    <div
      v-if="showImageLibrarySection"
      class="base-grid__image-library"
      data-image-library="true"
    >
      <div class="base-grid__picker-group-title" role="presentation">
        {{ tGrid('base.grid.image.libraryTitle') }}
      </div>
      <CustomTextInput
        type="search"
        size="compact"
        :model-value="imageLibraryQuery"
        :placeholder="tGrid('base.grid.image.librarySearchPlaceholder')"
        :aria-label="tGrid('base.grid.image.librarySearchPlaceholder')"
        :disabled="session.submitting"
        data-image-library-search="true"
        @update:model-value="imageLibraryQuery = $event"
      >
        <template #icon><SearchIcon /></template>
      </CustomTextInput>
      <div v-if="showLibraryNoMatch" class="base-grid__popover-empty">
        {{ tGrid('base.grid.image.libraryEmpty') }}
      </div>
      <div v-else class="base-grid__choice-scroll" data-linnya-scrollbar="small">
        <div class="base-grid__picker-list" role="listbox">
          <button
            v-for="candidate in imageLibraryItems"
            :key="candidate.assetId"
            type="button"
            role="option"
            class="base-grid__picker-option base-grid__picker-option--media"
            :class="{
              'base-grid__picker-option--selected': parsedAssets?.assetIds.includes(
                candidate.assetId
              ),
            }"
            :aria-selected="parsedAssets?.assetIds.includes(candidate.assetId) ? 'true' : 'false'"
            :data-image-library-item="candidate.assetId"
            @click="appendAndCommitAssets([candidate.assetId])"
          >
            <span class="base-grid__thumb" aria-hidden="true">
              <img
                v-if="table.resolveAssetUrl?.(candidate.assetId)"
                class="base-grid__thumb-img"
                :src="table.resolveAssetUrl?.(candidate.assetId) ?? ''"
                :alt="candidate.label"
              />
              <ImageIcon v-else class="base-grid__thumb-fallback" />
            </span>
            <span class="base-grid__picker-option-label">{{ candidate.label }}</span>
            <span class="base-grid__picker-option-check" aria-hidden="true">
              <CheckmarkIcon v-if="parsedAssets?.assetIds.includes(candidate.assetId)" />
            </span>
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="!table.pickImageAssets && !table.listProjectImageAssets"
      class="base-grid__image-id-row"
      data-image-manual-add="true"
    >
      <div class="base-grid__image-id-input">
        <CustomTextInput
          size="compact"
          :model-value="manualAssetIdDraft"
          :placeholder="tGrid('base.grid.image.assetIdPlaceholder')"
          :disabled="session.submitting"
          data-image-asset-input="true"
          @update:model-value="manualAssetIdDraft = $event"
          @keydown="onManualAssetKeydown"
        />
      </div>
      <BaseButton
        variant="secondary"
        size="sm"
        :disabled="session.submitting || !manualAssetIdDraft.trim()"
        data-image-asset-confirm="true"
        @click="handleAddManualAssetId"
      >
        <template #icon><AddIcon /></template>
        {{ tGrid('base.grid.image.addConfirm') }}
      </BaseButton>
    </div>

    <ImagePreviewModal
      v-if="previewImage"
      :is-visible="true"
      :src="previewImage.src"
      :alt="previewImage.alt"
      :source-element="previewImage.sourceElement"
      @close="previewImage = null"
    />
  </div>
</template>
