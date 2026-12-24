<script setup lang="ts">
/**
 * 一格里的文件逐个列出：记录详情的字段和格子的弹出列表共用。
 * 每行：类型图标、文件名（能直接打开的可点）、第二行状态字和说明，或者大小和修改时间。
 * 行尾“更多”只在悬停、键盘聚焦或菜单打开时出现（设计规范 9.6）；菜单由列表自己开关。
 */
import { IconButton, MiddleTruncateText, PopoverRow } from '@linnya/renderer-ui';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import { computed, shallowRef } from 'vue';
import type { FileLinkAction, FileLinkPresentation } from '../definitions/fileLinks';
import { menuForFileLink, metaSegments } from '../functions/fileLinkPresentation';
import type { FileLinkText } from '../functions/fileLinkText';
import { fileLinkMetaFormat } from '../orchestration/useFileLinkItems';
import FileLinkIcon from './FileLinkIcon.vue';
import FileLinkMenu from './FileLinkMenu.vue';

const props = defineProps<{
  items: readonly FileLinkPresentation[];
  text: FileLinkText;
  /** 有写入入口时菜单里才有换文件、移除。 */
  writable: boolean;
}>();

const emit = defineEmits<{
  action: [action: FileLinkAction, item: FileLinkPresentation, anchorEl: HTMLElement | null];
}>();

const format = fileLinkMetaFormat();
const menu = shallowRef<{ readonly item: FileLinkPresentation; readonly anchorEl: HTMLElement } | null>(null);
const menuItems = computed(() => (menu.value ? menuForFileLink(menu.value.item, props.text, { writable: props.writable }) : []));

function toggleMenu(item: FileLinkPresentation, event: MouseEvent): void {
  const anchor = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  menu.value = menu.value?.item.locator === item.locator || !anchor ? null : { item, anchorEl: anchor };
}

function onMenuSelect(action: FileLinkAction): void {
  const current = menu.value;
  menu.value = null;
  if (current) emit('action', action, current.item, current.anchorEl);
}

function onNameClick(item: FileLinkPresentation, event: MouseEvent): void {
  if (!item.opensOnClick) return;
  emit('action', 'open', item, event.currentTarget instanceof HTMLElement ? event.currentTarget : null);
}
</script>

<template>
  <div class="file-links-list" data-file-links-list="true">
    <PopoverRow
      v-for="item in items"
      :key="item.locator"
      as="div"
      class="file-links-list__item"
      :data-tone="item.tone"
      :data-menu-open="menu?.item.locator === item.locator ? 'true' : undefined"
      data-file-link-row="true"
    >
      <template #leading><FileLinkIcon :kind="item.icon" class="file-links-list__icon" /></template>
      <template #label>
        <button
          v-if="item.opensOnClick"
          type="button"
          class="file-links-list__name file-links-list__name--openable"
          :data-linnya-tooltip="item.path"
          data-file-link-action="open"
          @mousedown.stop
          @click.stop="onNameClick(item, $event)"
        ><MiddleTruncateText :text="item.name" /></button>
        <span v-else class="file-links-list__name" :data-linnya-tooltip="item.path"><MiddleTruncateText :text="item.name" /></span>
      </template>
      <template v-if="metaSegments(item, text, format).length > 0" #description>
        <span class="file-links-list__meta">
          <template v-for="(segment, segmentIndex) in metaSegments(item, text, format)" :key="segmentIndex">
            <span v-if="segmentIndex > 0" class="file-links-list__sep"> · </span>
            <span
              :class="[segment.keep ? 'file-links-list__keep' : null, segment.tone ? 'file-link-caption' : null]"
              :data-tone="segment.tone"
            >{{ segment.text }}</span>
          </template>
        </span>
      </template>
      <template #trailing>
        <IconButton
          class="file-links-list__more"
          size="xs"
          variant="ghost"
          :label="text('base.file.moreAria', { name: item.name })"
          data-file-link-more="true"
          data-file-link-action="more"
          @mousedown.stop
          @click.stop="toggleMenu(item, $event)"
        >
          <MoreIcon />
        </IconButton>
      </template>
    </PopoverRow>
    <slot />
    <FileLinkMenu
      :anchor-el="menu?.anchorEl ?? null"
      :items="menuItems"
      :menu-label="text('base.file.menuAria')"
      @select="onMenuSelect"
      @close="menu = null"
    />
  </div>
</template>
