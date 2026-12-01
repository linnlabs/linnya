import { TextSelection, AllSelection } from 'prosemirror-state';
import { CellSelection } from '@tiptap/pm/tables';
import type { ToolbarProvider, ToolbarContext, ToolbarButton } from '../types';
import TextSelectionToolbar from '../ui/TextSelectionToolbar.vue';

export const commonTextSelectionProvider: ToolbarProvider = {
  name: 'common-text-selection',
  weight: 50,

  shouldShow: (context: ToolbarContext) => {
    const { selection } = context.editor.state;

    // 不在表格单元格多选时才显示
    if (selection instanceof CellSelection) return false;

    // 只在非空的文本选区时显示
    if (selection.empty) return false;
    if (!(selection instanceof TextSelection || selection instanceof AllSelection)) return false;

    // 只选中了换行或空白（例如在行尾空白处双击）时没有可格式化的内容，不弹工具栏；
    // 行内公式、文档引用等原子节点按一个占位字符计入，单独选中它们仍会显示。
    const text = context.editor.state.doc.textBetween(selection.from, selection.to, '', '\uFFFC');
    return text.trim().length > 0;
  },

  getItems: (context: ToolbarContext): ToolbarButton[] => {
    return [
      {
        id: 'common-text-toolbar',
        component: TextSelectionToolbar,
        props: {
          editor: context.editor,
        },
      },
    ];
  },
};

