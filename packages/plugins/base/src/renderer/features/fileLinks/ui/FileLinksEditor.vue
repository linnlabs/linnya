<script setup lang="ts">
/**
 * 文件格的弹出列表（回车、双击或点格子里的文件名打开，和图片列同一种交互）：
 * 逐个列出文件和各自的状态，每个文件有自己的菜单；底部是选择文件、选择文件夹；可以直接把文件拖进来。
 * 改动都通过 commit 交回网格编辑会话写入，撤销也走网格的撤销栈。
 */
import type { HostFileLocator, JsonValue } from '@app/schemas';
import { BaseButton, PopoverFooter, PopoverList, PopoverText } from '@linnya/renderer-ui';
import { AddIcon, FolderAddIcon } from '@linnya/renderer-ui/icons';
import { onBeforeUnmount, shallowRef, watch } from 'vue';
import type { GridTranslateFn } from '../../grid/messages';
import type { FileLinkAction, FileLinkPresentation } from '../definitions/fileLinks';
import { fileTransferSource } from '../functions/fileLinkTransfer';
import { buildFilesValue, parseFilesValue } from '../functions/fileLinkValue';
import { mergeFileLinks } from '../../../../shared/features/fileLinks/fileLinkPaths';
import { runFileLinkAction } from '../orchestration/fileLinkActions';
import { useFileLinkItems } from '../orchestration/useFileLinkItems';
import FileLinksList from './FileLinksList.vue';

const props = withDefaults(
  defineProps<{
    value: JsonValue | undefined;
    rowId: string;
    columnId: string;
    submitting?: boolean;
    translate?: GridTranslateFn;
  }>(),
  { submitting: false, translate: undefined }
);

const emit = defineEmits<{
  commit: [value: JsonValue];
}>();

const { runtime, text, items } = useFileLinkItems(
  () => props.value,
  () => props.translate
);
const bodyRef = shallowRef<HTMLElement | null>(null);
const dragOver = shallowRef(false);

// 拖放、粘贴要先把接收区登记给 Host，Host 只在登记过的元素上交出路径。
let unbind: (() => void) | null = null;
watch(bodyRef, element => {
  unbind?.();
  unbind = element ? runtime.bindTransferTarget(element) : null;
});
onBeforeUnmount(() => unbind?.());

function commitLocators(next: readonly HostFileLocator[]): void {
  if (props.submitting) return;
  emit('commit', buildFilesValue(next));
}

function append(added: readonly HostFileLocator[]): void {
  if (added.length === 0) return;
  commitLocators(mergeFileLinks(parseFilesValue(props.value), added));
}

function pick(kind: 'file' | 'directory'): void {
  if (props.submitting) return;
  // 同步发出：选择框要借这次点击的手势。
  void runtime.pick(kind, 'multiple').then(append);
}

function onAction(action: FileLinkAction, item: FileLinkPresentation, anchorEl: HTMLElement | null): void {
  runFileLinkAction(action, item, {
    runtime,
    rowId: props.rowId,
    columnId: props.columnId,
    locators: parseFilesValue(props.value),
    anchorEl,
    write: commitLocators,
  });
}

function onDragOver(event: DragEvent): void {
  if (!fileTransferSource(event.dataTransfer?.types)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'link';
  dragOver.value = true;
}

function onDragLeave(event: DragEvent): void {
  const related = event.relatedTarget;
  if (related instanceof Node && bodyRef.value?.contains(related)) return;
  dragOver.value = false;
}

function onDrop(event: DragEvent): void {
  dragOver.value = false;
  const source = fileTransferSource(event.dataTransfer?.types);
  if (!source) return;
  event.preventDefault();
  // 必须在 drop 事件处理期间向 Host 取，事件结束后就取不到了。
  void runtime.takeTransfer('drop', { fromWorkspaceTree: source === 'workspaceTree' }).then(append);
}

function onPaste(event: ClipboardEvent): void {
  if (fileTransferSource(event.clipboardData?.types) !== 'files') return;
  event.preventDefault();
  void runtime.takeTransfer('paste').then(append);
}
</script>

<template>
  <div
    ref="bodyRef"
    class="base-grid__popover-body file-links-popover"
    :class="{ 'base-grid__popover-body--drop-active': dragOver }"
    data-editor-type="file"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
    @paste="onPaste"
  >
    <PopoverText v-if="items.length === 0" kind="empty">{{ text('base.file.empty') }}</PopoverText>
    <PopoverList v-else class="file-links-popover__list">
      <FileLinksList :items="items" :text="text" :writable="true" @action="onAction" />
    </PopoverList>
    <PopoverFooter
      v-if="runtime.available"
      :divided="items.length > 0"
      :class="{ 'base-grid__popover-footer--bare': items.length === 0 }"
    >
      <span class="base-grid__popover-footer-left">
        <BaseButton variant="secondary" size="sm" :disabled="submitting" data-file-pick="file" @click="pick('file')">
          <template #icon><AddIcon /></template>
          {{ text('base.file.pickFile') }}
        </BaseButton>
        <BaseButton variant="ghost" size="sm" :disabled="submitting" data-file-pick="directory" @click="pick('directory')">
          <template #icon><FolderAddIcon /></template>
          {{ text('base.file.pickFolder') }}
        </BaseButton>
      </span>
    </PopoverFooter>
  </div>
</template>
