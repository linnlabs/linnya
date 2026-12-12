<script setup lang="ts">
/**
 * 文件列的格子显示（网格、卡片）与记录详情里的字段显示。
 * 网格里：最需要处理的那个文件露在外面（图标、文件名、状态字），其余收成 +N；能直接打开的点文件名就交给 Host 打开，
 * 其他情况点文件名、+N 或空格子的“选择文件”都打开这一格的弹出列表（由网格按 data-file-links-trigger 处理）。
 * 记录详情里：按存储顺序逐个列出，每个带状态说明和自己的菜单。
 */
import type { HostFileLocator, JsonValue } from '@app/schemas';
import { MiddleTruncateText } from '@linnya/renderer-ui';
import { AddIcon } from '@linnya/renderer-ui/icons';
import type { GridTranslateFn } from '../../grid/messages';
import type { FileLinkAction, FileLinkPresentation } from '../definitions/fileLinks';
import { runFileLinkAction } from '../orchestration/fileLinkActions';
import { useFileLinkItems } from '../orchestration/useFileLinkItems';
import { parseFilesValue } from '../functions/fileLinkValue';
import FileLinkIcon from './FileLinkIcon.vue';
import FileLinksList from './FileLinksList.vue';

const props = withDefaults(
  defineProps<{
    value: JsonValue | undefined;
    readonly?: boolean;
    /** 记录详情：逐个列出。 */
    wrapChips?: boolean;
    /** 记录详情里这一格属于哪条记录；有它菜单里才能换文件、移除。 */
    record?: { readonly rowId: string; readonly columnId: string; readonly version: number } | null;
    translate?: GridTranslateFn;
  }>(),
  { readonly: false, wrapChips: false, record: null, translate: undefined }
);

const { runtime, text, items, first, hidden } = useFileLinkItems(
  () => props.value,
  () => props.translate
);

function openChip(item: FileLinkPresentation, event: MouseEvent): void {
  runtime.open(item.locator, event.currentTarget instanceof HTMLElement ? event.currentTarget : null);
}

function confirmPending(): void {
  runtime.confirm(items.value.filter(item => item.tone === 'pending').map(item => item.locator));
}

function onListAction(action: FileLinkAction, item: FileLinkPresentation, anchorEl: HTMLElement | null): void {
  const record = props.record;
  const locators = parseFilesValue(props.value);
  runFileLinkAction(action, item, {
    runtime,
    rowId: record?.rowId ?? '',
    columnId: record?.columnId ?? '',
    locators,
    anchorEl,
    write: (next: readonly HostFileLocator[]) =>
      record ? runtime.writeCell({ ...record, locators }, next) : Promise.resolve(false),
  });
}
</script>

<template>
  <FileLinksList
    v-if="wrapChips"
    :items="items"
    :text="text"
    :writable="!readonly && record !== null"
    data-cell-kind="file"
    @action="onListAction"
  >
    <!-- 点它冒泡到详情字段，打开和格子同一个弹出列表，在那里选择文件或文件夹。 -->
    <span
      v-if="!readonly && record !== null && runtime.available"
      class="base-grid__image-empty-trigger file-links-list__add"
      data-file-links-trigger="true"
    >
      <AddIcon class="base-grid__image-empty-icon" />
      <span>{{ text('base.file.add') }}</span>
    </span>
  </FileLinksList>

  <span v-else class="file-links-cell" data-cell-kind="file">
    <template v-if="first">
      <!-- 能直接打开的：点了交给 Host，不进编辑；mousedown 不冒泡，免得先选中格子再开拖选。 -->
      <button
        v-if="first.opensOnClick && runtime.available"
        type="button"
        class="file-link-chip file-link-chip--openable"
        :data-tone="first.tone"
        :data-linnya-tooltip="first.path"
        data-file-link-chip="true"
        @mousedown.stop
        @dblclick.stop
        @click.stop="openChip(first, $event)"
      >
        <FileLinkIcon :kind="first.icon" class="base-grid__chip-icon file-link-chip__icon" />
        <span class="file-link-chip__name"><MiddleTruncateText :text="first.name" /></span>
      </button>
      <span
        v-else
        class="file-link-chip"
        :data-tone="first.tone"
        :data-linnya-tooltip="first.path"
        data-file-link-chip="true"
        data-file-links-trigger="true"
      >
        <FileLinkIcon :kind="first.icon" class="base-grid__chip-icon file-link-chip__icon" />
        <span class="file-link-chip__name"><MiddleTruncateText :text="first.name" /></span>
      </span>
      <!-- “等你确认”能直接点：在这次点击里请 Host 弹系统确认框，确认这一格里所有等确认的链接。 -->
      <button
        v-if="first.tone === 'pending' && runtime.available"
        type="button"
        class="file-link-caption file-link-caption--action"
        :data-tone="first.tone"
        data-file-link-confirm="true"
        @mousedown.stop
        @dblclick.stop
        @click.stop="confirmPending"
      >{{ first.caption }}</button>
      <span
        v-else-if="first.caption"
        class="file-link-caption"
        :data-tone="first.tone"
        data-file-links-trigger="true"
      >{{ first.caption }}</span>
      <span
        v-if="hidden.count > 0"
        class="base-grid__cell-overflow file-links-cell__overflow"
        :data-linnya-tooltip="hidden.tooltip"
        data-file-links-overflow="true"
        data-file-links-trigger="true"
      >+{{ hidden.count }}</span>
    </template>
    <template v-else-if="!readonly && runtime.available">
      <!-- 从{finder}拖着文件经过空格子时（网格给格子打上 data-image-drop-active）换成这句说明。 -->
      <span class="file-links-cell__drop-hint" data-file-drop-hint="true">{{ text('base.file.dropHint') }}</span>
      <span class="base-grid__image-empty-trigger file-links-cell__add" data-file-links-trigger="true">
        <AddIcon class="base-grid__image-empty-icon" />
        <span>{{ text('base.file.add') }}</span>
      </span>
    </template>
  </span>
</template>
