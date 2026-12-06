<template>
  <div
    v-if="!tableAiModeStore.isActive"
    class="table-toolbar-root"
  >
    <!-- 按钮与下拉用 Renderer UI 的工具条组件，与正文选区浮条同一尺寸、同一菜单位置和动效。 -->
    <ToolbarGroup>
      <ToolbarButton
        class="table-toolbar-ai-fill"
        :label="editorMessage('editor.tableBlock.toolbar.aiFillTitle')"
        @click="handleAiFill"
      >
        {{ editorMessage('editor.tableBlock.toolbar.aiFill') }}
      </ToolbarButton>
    </ToolbarGroup>

    <!-- 插入、删除行列移到行列柄与菜单（见 TableStructureChrome）；工具条只保留对多格选区有意义的动作。 -->
    <ToolbarGroup>
      <ToolbarMenuButton
        :label="editorMessage('editor.tableBlock.toolbar.alignTitle')"
        :options="alignOptions"
        min-width="140px"
        @select="handleAlignAction"
      >
        {{ editorMessage('editor.tableBlock.toolbar.align') }}
      </ToolbarMenuButton>
    </ToolbarGroup>

    <!-- 合并 / 拆分操作组 -->
    <ToolbarGroup>
      <ToolbarButton
        :label="editorMessage('editor.tableBlock.toolbar.mergeCellsTitle')"
        @click="mergeCellsCommand"
      >
        {{ editorMessage('editor.tableBlock.toolbar.merge') }}
      </ToolbarButton>
      <ToolbarButton
        :label="editorMessage('editor.tableBlock.toolbar.splitCellTitle')"
        @click="splitCellCommand"
      >
        {{ editorMessage('editor.tableBlock.toolbar.split') }}
      </ToolbarButton>
    </ToolbarGroup>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import type { Editor } from '@tiptap/core';
import { mergeCells, splitCell } from '../commands/tableCellCommands';
import { alignCellLeft, alignCellCenter, alignCellRight } from '../commands/tableAlignCommands';
import { useTableAiInteraction } from '../ui/composables/useTableAiInteraction';
import { floatingToolbarService } from '../../../features/floating-toolbar/service';
import { ToolbarButton, ToolbarGroup, ToolbarMenuButton } from '@linnya/renderer-ui';
import { useTableAiModeStore } from '../../../features/table-ai-mode';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import { buildTableBlockAlignOptions } from '../functions/tableBlockPresentation';
import {
  executeTableToolbarCommand,
  type TableToolbarCommand,
} from './tableToolbarSelection';

const props = defineProps<{
  editor: Editor | null;
}>();

const tableAiModeStore = useTableAiModeStore();
const { editorMessage } = useEditorLocalization();
const alignOptions = computed(() => buildTableBlockAlignOptions(editorMessage));
// 监听 AI 模式状态，一旦进入 AI 模式则关闭工具栏
watch(() => tableAiModeStore.isActive, (isTableMode) => {
  if (isTableMode) {
    floatingToolbarService.close();
  }
}, { immediate: true });

// 为 useTableAiInteraction 构造一个与原 TableFloatingToolbar 类似的 mergedEditorProps
const mergedEditorProps = computed(() => ({
  editor: props.editor,
  showToolbar: true,
  position: { top: 0, left: 0 },
  // 这些字段在 AI 交互中主要用于命令执行状态和隐藏工具栏，这里给出安全的默认实现
  setCommandExecuting: () => {},
  requestHideToolbar: () => {
    floatingToolbarService.close();
  },
}));

// 复用表格 AI 交互逻辑（包括启用侧边栏表格模式等）
const { handleAIAction } = useTableAiInteraction({
  mergedEditorProps,
  hideToolbar: () => {
    floatingToolbarService.close();
  },
});

const executeTableCommand = (commandFn: TableToolbarCommand): boolean => {
  return executeTableToolbarCommand(props.editor, commandFn);
};

const mergeCellsCommand = () => executeTableCommand(mergeCells);
const splitCellCommand = () => executeTableCommand(splitCell);

const alignLeftCommand = () => executeTableCommand(alignCellLeft);
const alignCenterCommand = () => executeTableCommand(alignCellCenter);
const alignRightCommand = () => executeTableCommand(alignCellRight);

const handleAiFill = async () => {
  if (!props.editor) return;
  try {
    await handleAIAction('aiFill');
    // AI 模式启用后，悬浮工具栏可以适当延迟关闭，避免闪烁
    globalThis.setTimeout(() => floatingToolbarService.close(), 100);
  } catch (error: unknown) {
    console.error('[TableSimpleToolbar] 启用表格AI填充失败:', error);
    // 这里不使用 alert，避免打断用户；可以后续改成统一的通知机制
  }
};

const handleAlignAction = (value: string) => {
  switch (value) {
    case 'alignLeft':
      alignLeftCommand();
      break;
    case 'alignCenter':
      alignCenterCommand();
      break;
    case 'alignRight':
      alignRightCommand();
      break;
  }
};
</script>
