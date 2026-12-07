<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import { BaseButton, CustomTextInput, IconButton, NavList, NavListItem } from '@linnya/renderer-ui';
import { AddIcon, CheckmarkIcon, DeleteIcon, ImageIcon } from '@linnya/renderer-ui/icons';
import { computed, ref, watch } from 'vue';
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
const imagePicking = ref(false);
const manualAssetIdDraft = ref('');
let imageLibraryGen = 0;

async function loadProjectImages(query: string): Promise<void> {
  if (!props.table.listProjectImageAssets) return;
  const myGen = ++imageLibraryGen;
  imageLibraryLoading.value = true;
  try {
    const items = await props.table.listProjectImageAssets({
      containerId: props.table.containerId,
      query,
    });
    if (myGen === imageLibraryGen) imageLibraryItems.value = items;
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
</script>

<template>
  <div class="base-grid__popover-body" data-editor-type="image">
    <div v-if="!parsedAssets || parsedAssets.assetIds.length === 0" class="base-grid__popover-empty">
      {{ tGrid('base.grid.image.empty') }}
    </div>
    <div v-else class="base-grid__image-popover-list">
      <div
        v-for="assetId in parsedAssets.assetIds"
        :key="assetId"
        class="base-grid__image-popover-item"
        :data-image-item-id="assetId"
      >
        <span class="base-grid__thumb base-grid__thumb--lg">
          <img
            v-if="table.resolveAssetUrl?.(assetId)"
            class="base-grid__thumb-img"
            :src="table.resolveAssetUrl?.(assetId) ?? ''"
            :alt="tGrid('base.grid.image.thumbnailAlt', { id: assetId })"
          />
          <ImageIcon v-else class="base-grid__thumb-fallback" />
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

    <div v-if="table.pickImageAssets" class="base-grid__popover-footer">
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
      v-if="table.listProjectImageAssets"
      class="base-grid__image-library"
      data-image-library="true"
    >
      <div class="base-grid__choice-group-title">{{ tGrid('base.grid.image.libraryTitle') }}</div>
      <CustomTextInput
        size="compact"
        :model-value="imageLibraryQuery"
        :placeholder="tGrid('base.grid.image.librarySearchPlaceholder')"
        :disabled="session.submitting"
        data-image-library-search="true"
        @update:model-value="imageLibraryQuery = $event"
      />
      <div
        v-if="!imageLibraryLoading && imageLibraryItems.length === 0"
        class="base-grid__popover-empty"
      >
        {{ tGrid('base.grid.image.libraryEmpty') }}
      </div>
      <div v-else class="base-grid__choice-scroll" data-linnya-scrollbar="small">
        <NavList role="listbox">
          <NavListItem
            v-for="candidate in imageLibraryItems"
            :key="candidate.assetId"
            role="option"
            :aria-selected="parsedAssets?.assetIds.includes(candidate.assetId) ? 'true' : 'false'"
            :data-image-library-item="candidate.assetId"
            @click="appendAndCommitAssets([candidate.assetId])"
          >
            <template #icon>
              <span class="base-grid__thumb">
                <img
                  v-if="table.resolveAssetUrl?.(candidate.assetId)"
                  class="base-grid__thumb-img"
                  :src="table.resolveAssetUrl?.(candidate.assetId) ?? ''"
                  :alt="candidate.label"
                />
                <ImageIcon v-else class="base-grid__thumb-fallback" />
              </span>
            </template>
            {{ candidate.label }}
            <template #trailing>
              <CheckmarkIcon v-if="parsedAssets?.assetIds.includes(candidate.assetId)" />
            </template>
          </NavListItem>
        </NavList>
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
  </div>
</template>
