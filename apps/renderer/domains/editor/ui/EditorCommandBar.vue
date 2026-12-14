<template>
  <CommandBar
    v-if="editor"
    class="editor-command-bar"
    :aria-label="editorMessage('editor.menu.label')"
  >
    <!-- 光标在表格里时，单元格放不下的块（标题、列表、引用、表格）直接隐藏，不再一排灰掉。
         下拉统一用 ToolbarMenuButton：命令条停在文档底部，下方放不下，菜单翻到上方并从靠按钮的角长出来。 -->
    <ToolbarGroup v-if="!isInTable">
      <ToolbarMenuButton
        :label="editorMessage('editor.menu.headingLevel')"
        :options="headingOptions"
        :model-value="currentHeadingMenuValue"
        :active="isAnyHeadingActive"
        show-selected-checkmark
        @select="selectHeading"
      >
        <span v-if="currentHeadingLevel" class="editor-command-bar__level">H{{ currentHeadingLevel }}</span>
        <HeadingIcon v-else />
      </ToolbarMenuButton>
    </ToolbarGroup>

    <ToolbarGroup v-if="!isInTable">
      <ToolbarMenuButton
        :label="editorMessage('editor.menu.list')"
        :options="listOptions"
        :model-value="activeListType"
        :active="isListActive"
        show-selected-checkmark
        @select="toggleListItem"
      >
        <NumberedListIcon v-if="activeListType === 'ordered'" />
        <BulletListIcon v-else />
      </ToolbarMenuButton>
      <ToolbarButton
        :active="editor.isActive('quoteBlock')"
        :label="editorMessage('editor.menu.quoteBlock')"
        :data-linnya-tooltip="editorMessage('editor.menu.quoteBlock')"
        @click="toggleQuoteBlock"
      >
        <QuoteIcon />
      </ToolbarButton>
    </ToolbarGroup>

    <ToolbarGroup>
      <ToolbarButton
        :label="editorMessage('editor.menu.insertImage')"
        :data-linnya-tooltip="editorMessage('editor.menu.insertImage')"
        @click="insertImage"
      >
        <ImageIcon />
      </ToolbarButton>
      <ToolbarMenuButton
        v-if="!isInTable"
        :label="editorMessage('editor.menu.insertTable')"
        :arrow="false"
      >
        <TableIcon />
        <template #panel="{ close }">
          <TableSizeSelector
            @confirm="insertTable($event, close)"
            @cancel="close"
          />
        </template>
      </ToolbarMenuButton>
    </ToolbarGroup>

    <ToolbarGroup>
      <ToolbarMenuButton
        :label="editorMessage('editor.menu.moreInserts')"
        :options="moreOptions"
        :arrow="false"
        align="end"
        @select="runMoreItem"
      >
        <MoreIcon direction="horizontal" />
      </ToolbarMenuButton>
    </ToolbarGroup>

    <ToolbarGroup>
      <ToolbarButton
        :label="editorMessage('editor.menu.collapse')"
        :data-linnya-tooltip="editorMessage('editor.menu.collapse')"
        @click="collapseMenuBar"
      >
        <ChevronIcon direction="down" />
      </ToolbarButton>
    </ToolbarGroup>
  </CommandBar>
</template>

<script setup>
import { computed } from 'vue';
import { CommandBar, ToolbarButton, ToolbarGroup, ToolbarMenuButton } from '@linnya/renderer-ui';
import {
  BulletListIcon,
  ChevronIcon,
  HeadingIcon,
  ImageIcon,
  MoreIcon,
  NumberedListIcon,
  QuoteIcon,
  TableIcon,
} from '@linnya/renderer-ui/icons';
import { useUIStore } from '../../../shared/stores/ui';
import { useNotificationStore } from '@/app/notification';
import { useEditorDocumentSettingsStore } from '../features/DocumentSettings';
import { convertToListItem, convertToQuoteBlock, isInsideTable, setBaseBlock } from '../extensions/core/commands/ConversionCommands';
import { applyHeadingLevel } from '../orchestration/applyHeadingLevel';
import {
  parseFloatingToolbarHeadingOption,
  readFloatingToolbarHeadingOptions,
  toFloatingToolbarHeadingMenuValue,
} from '../features/floating-toolbar/functions/floatingToolbarPresentation';
import { createSlashMenuItems } from '../features/SlashMenu/definitions/slashMenuItems';
import TableSizeSelector from '../blocks/TableBlock/ui/TableSizeSelector.vue';
import { pickEmbedAndInsertImage } from '../blocks/ImageBlock/orchestration/embedAndInsertImage';
import { useEditorLocalization } from './useEditorLocalization';

/**
 * Markdown 文档顶部居中的悬浮命令条：标题 ▾ | 列表 ▾ 引用 | 图片 表格 | …。
 * 粗体、斜体交给选区工具条与快捷键；“…”列出斜杠菜单里命令条上没有的条目，与斜杠菜单同一份清单。
 */

/** 命令条上已有直接入口的斜杠条目，不在“…”里重复。 */
const ITEMS_ON_BAR = new Set(['heading1', 'heading2', 'heading3', 'heading4', 'bulletList', 'orderedList', 'quoteBlock', 'tableBlock', 'imageBlock']);

const uiStore = useUIStore();
const notificationStore = useNotificationStore();
const editorDocumentSettings = useEditorDocumentSettingsStore();
const { editorMessage } = useEditorLocalization();

const editor = computed(() => uiStore.getEditor());

const isInTable = computed(() => (editor.value?.state ? isInsideTable(editor.value.state) : false));
const isAnyHeadingActive = computed(() => editor.value?.isActive('headingBlock') ?? false);
const currentHeadingLevel = computed(() => {
  if (!editor.value) return null;
  for (let level = 1; level <= 6; level += 1) {
    if (editor.value.isActive('headingBlock', { level })) return level;
  }
  return null;
});
const currentHeadingMenuValue = computed(() => (
  toFloatingToolbarHeadingMenuValue(currentHeadingLevel.value)
));
const activeListType = computed(() => {
  if (editor.value?.isActive('listItemBlock', { listType: 'ordered' })) return 'ordered';
  if (editor.value?.isActive('listItemBlock', { listType: 'bullet' })) return 'bullet';
  return null;
});
const isListActive = computed(() => activeListType.value !== null);

const headingOptions = computed(() => readFloatingToolbarHeadingOptions(editorMessage));
const listOptions = computed(() => [
  { value: 'bullet', text: editorMessage('editor.menu.bulletList') },
  { value: 'ordered', text: editorMessage('editor.menu.orderedList') },
]);

const slashMenu = computed(() => createSlashMenuItems(editorMessage));
const moreOptions = computed(() => {
  const { items, groupOrder } = slashMenu.value;
  const options = [];
  for (const group of groupOrder) {
    const groupItems = items.filter(item => item.group === group && !ITEMS_ON_BAR.has(item.id));
    if (!groupItems.length) continue;
    options.push({ isGroup: true, label: group });
    for (const item of groupItems) {
      options.push({
        value: item.id ?? item.title,
        text: item.title,
        iconComponent: item.iconComponent,
        shortcut: item.shortcut,
      });
    }
  }
  return options;
});

function collapseMenuBar() {
  editorDocumentSettings.setMenuBarVisible(false);
}

function dispatchConversion(command) {
  command({ state: editor.value.state, dispatch: editor.value.view.dispatch });
  editor.value.commands.focus();
}

function selectHeading(value) {
  if (editor.value) applyHeadingLevel(editor.value, parseFloatingToolbarHeadingOption(value));
}

/** 选中当前已是的列表类型时转回正文，否则转换为该类型。 */
function toggleListItem(listType) {
  if (editor.value && (listType === 'bullet' || listType === 'ordered')) {
    dispatchConversion(activeListType.value === listType ? setBaseBlock() : convertToListItem(listType));
  }
}

function toggleQuoteBlock() {
  if (editor.value) dispatchConversion(convertToQuoteBlock());
}

function insertTable({ rows, cols, withHeaderRow }, close) {
  // 先关面板（焦点还给按钮），再插入并把焦点交给正文。
  close();
  editor.value?.chain().focus().insertTable({ rows, cols, withHeaderRow }).run();
}

async function insertImage() {
  if (!editor.value) {
    notificationStore.show(editorMessage('editor.menu.toast.editorNotReady'), 'error');
    return;
  }
  await pickEmbedAndInsertImage({
    editor: editor.value,
    dialogTitle: editorMessage('editor.menu.imageDialog.title'),
    imageFilterName: editorMessage('editor.menu.imageDialog.filterName'),
    insertedMessageKey: 'editor.menu.toast.imageInserted',
    unavailableMessageKey: 'editor.menu.toast.imageDialogUnavailable',
    failedMessageKey: 'editor.menu.toast.imageFlowFailed',
  });
}

/** 从命令条执行斜杠条目：光标处的空范围代替斜杠触发文本。 */
function runMoreItem(id) {
  const item = slashMenu.value.items.find(candidate => (candidate.id ?? candidate.title) === id);
  if (!item || !editor.value) return;
  const { from } = editor.value.state.selection;
  void item.command({ editor: editor.value, range: { from, to: from } });
}
</script>
