import {
  BookIcon,
  BulletListIcon,
  DividerIcon,
  HeadingIcon,
  ImageIcon,
  LinnyaIcon,
  NumberedListIcon,
  QuoteIcon,
  SigmaIcon,
  TableIcon,
  TerminalIcon,
} from '@linnya/renderer-ui/icons'
import { PositionUtils } from '../../../extensions/position/PositionUtils'
import { useUIStore } from '../../../../../shared/stores/ui'
import { pickEmbedAndInsertImage } from '../../../blocks/ImageBlock/orchestration/embedAndInsertImage'
import { openAiWritingPrompt } from '../../AiWriting/orchestration/openAiWritingPrompt'
import { createChartSlashItems } from '../../../blocks/ChartBlock/menu/chartSlashItems'

/**
 * 斜杠菜单与 Markdown 命令条“更多插入”共用的唯一条目清单。
 * 每项 command({ editor, range }) 先删去 range（斜杠触发文本；从命令条调用时是光标处的空范围）再执行。
 * 新增插入项只改这里，两个入口同时生效。
 *
 * @param {(key: string, params?: Record<string, unknown>) => string} editorMessage
 */
export function createSlashMenuItems(editorMessage) {
  const convertToGroup = editorMessage('editor.slash.group.convertTo');
  const insertGroup = editorMessage('editor.slash.group.insert');
  const chartGroup = editorMessage('editor.chart.slash.group');
  const aiGroup = editorMessage('editor.slash.group.ai');

  const items = [
    // --- 转换为 ---
    { id: 'heading1', title: editorMessage('editor.slash.item.heading1'), iconComponent: HeadingIcon, shortcut: '#', aliases: ['一级标题', 'h1'], group: convertToGroup, command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode('headingBlock', { level: 1 }).run() },
    { id: 'heading2', title: editorMessage('editor.slash.item.heading2'), iconComponent: HeadingIcon, shortcut: '##', aliases: ['二级标题', 'h2'], group: convertToGroup, command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode('headingBlock', { level: 2 }).run() },
    { id: 'heading3', title: editorMessage('editor.slash.item.heading3'), iconComponent: HeadingIcon, shortcut: '###', aliases: ['三级标题', 'h3'], group: convertToGroup, command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode('headingBlock', { level: 3 }).run() },
    { id: 'heading4', title: editorMessage('editor.slash.item.heading4'), iconComponent: HeadingIcon, shortcut: '####', aliases: ['四级标题', 'h4'], group: convertToGroup, command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode('headingBlock', { level: 4 }).run() },
    { id: 'bulletList', title: editorMessage('editor.slash.item.bulletList'), iconComponent: BulletListIcon, shortcut: '-', aliases: ['无序列表', 'bullet', 'ul'], group: convertToGroup, command: ({ editor, range }) => editor.chain().focus().deleteRange(range).convertToListItem('bullet').run() },
    // 参考 MenuBar：有序列表也是一个“块级结构”，这里用 convertToListItem('ordered') 进行转换
    { id: 'orderedList', title: editorMessage('editor.slash.item.orderedList'), iconComponent: NumberedListIcon, shortcut: '1.', aliases: ['有序列表', 'ordered', 'ol', 'number'], group: convertToGroup, command: ({ editor, range }) => editor.chain().focus().deleteRange(range).convertToListItem('ordered').run() },
    { id: 'quoteBlock', title: editorMessage('editor.slash.item.quoteBlock'), iconComponent: QuoteIcon, shortcut: '>', aliases: ['引用块', 'quote', 'blockquote'], group: convertToGroup, command: ({ editor, range }) => editor.chain().focus().deleteRange(range).convertToQuoteBlock().run() },
    { id: 'codeBlock', title: editorMessage('editor.slash.item.codeBlock'), iconComponent: TerminalIcon, shortcut: '```', aliases: ['代码块', 'code', 'pre'], group: convertToGroup, command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setCodeBlock().run() },
    {
      id: 'latexBlock', title: editorMessage('editor.slash.item.latexBlock'),
      iconComponent: SigmaIcon,
      shortcut: '$$',
      aliases: ['LaTeX 公式', 'latex', '数学', 'math'],
      group: convertToGroup,
      command: ({ editor, range }) => {
        // 1. Delete the trigger character
        // 2. Call the conversion command
        editor.chain().focus().deleteRange(range).convertToLatexBlock().run();
      }
    },
    {
      id: 'horizontalRule', title: editorMessage('editor.slash.item.horizontalRule'),
      iconComponent: DividerIcon,
      shortcut: '---',
      aliases: ['水平分割线', '水平线', 'divider', 'hr'],
      group: convertToGroup,
      command: ({ editor, range }) => {
        editor.chain().focus().executeInsertHorizontalRuleBeforeAndConvertNext({ range }).run();
      }
    },
    // --- 插入 ---（参考 MenuBar 的“Insertions”）
    {
      id: 'tableBlock', title: editorMessage('editor.slash.item.tableBlock'),
      iconComponent: TableIcon,
      aliases: ['表格块', 'table'],
      group: insertGroup,
      command: ({ editor, range }) => {
        // SlashMenu 场景下没有表格尺寸选择器：先给一个合理默认值（3x3，带表头）
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          .run();
      }
    },
    {
      id: 'imageBlock', title: editorMessage('editor.slash.item.imageBlock'),
      iconComponent: ImageIcon,
      aliases: ['图片块', 'image', 'pic'],
      group: insertGroup,
      command: async ({ editor, range }) => {
        // 先删除触发符与 query，再打开系统图片选择对话框
        editor.chain().focus().deleteRange(range).run();

        await pickEmbedAndInsertImage({
          editor,
          dialogTitle: editorMessage('editor.slash.imageDialog.title'),
          imageFilterName: editorMessage('editor.slash.imageDialog.filterName'),
          insertedMessageKey: 'editor.slash.toast.imageInserted',
          unavailableMessageKey: 'editor.slash.toast.imageDialogUnavailable',
          failedMessageKey: 'editor.slash.toast.imageFlowFailed',
        });
      }
    },

    // --- 图表 --- 八种图表各一项，选择后插入示例图表并打开源码面板
    ...createChartSlashItems(editorMessage, chartGroup),

    // AI 类
    {
      id: 'aiWriting', title: editorMessage('editor.slash.item.aiWriting'),
      iconComponent: LinnyaIcon,
      aliases: ['AI 写作', 'ai', 'write', '协助'],
      group: aiGroup,
      command: ({ editor, range }) => {
        // 删除斜杠触发符时不调用 editor.chain().focus()：
        // Tiptap 的 focus() 在编辑器未聚焦时会通过 requestAnimationFrame 延迟调用 view.focus()，
        // 从斜杠菜单鼠标点击或命令条“更多插入”触发时，该异步聚焦会晚于 AI 写作框的 nextTick 聚焦执行，
        // 导致焦点被抢回正文、直接输入与空格取消均落进 ProseMirror。
        if (range && range.from !== range.to) {
          editor.chain().deleteRange(range).run();
        }
        
        // 获取 UI Store
        const uiStore = useUIStore();
        
        // 获取当前光标位置（删除斜杠后）
        const { from } = editor.state.selection;
        
        // 获取位置工具并获取块信息（参考 AiInteraction.js 实现）
        const posUtils = new PositionUtils(editor);
        const blockInfo = posUtils.getBlockInfoFromPos(from);
        
        // 获取 rootBlock ID
        const rootBlockId = blockInfo?.rootBlock?.node.attrs.id;
        
        if (!rootBlockId) {
          console.error('[SlashMenu AI写作] 无法获取 RootBlock ID');
          return;
        }
        
        // 获取块元素并计算位置
        const blockElement = document.querySelector(`.root-block-outer[data-id="${rootBlockId}"]`);
        if (!blockElement) {
          console.error(`[SlashMenu AI写作] 无法找到 ID 为 ${rootBlockId} 的块元素`);
          return;
        }
        
        const blockRect = blockElement.getBoundingClientRect();
        const position = {
          top: blockRect.bottom + 5,
        };
        
        // 显示 AI 写作输入框
        openAiWritingPrompt(uiStore, {
          position,
          targetBlockId: rootBlockId,
          triggerPos: from,
        });
      }
    },

    // 插入引用（Phase 2 新增）
    {
      id: 'citation', title: editorMessage('editor.slash.item.citation'),
      iconComponent: BookIcon,
      aliases: ['cite', 'citation', '引用', '文献', 'ref'],
      group: insertGroup,
      command: async ({ editor, range }) => {
        // 删除斜杠触发符时不调用 editor.chain().focus()：
        // 编辑器失焦时 Tiptap 的 focus() 会通过 requestAnimationFrame 延迟聚焦正文，
        // 晚于 CitationPanel 的搜索框聚焦执行并把焦点抢回 ProseMirror。
        if (range && range.from !== range.to) {
          editor.chain().deleteRange(range).run();
        }
        
        // 动态导入 Citation 面板 store，避免循环依赖
        const { useCitationPanelStore } = await import('../../citation/store/useCitationPanelStore');
        const citationStore = useCitationPanelStore();
        
        // 打开 Citation 面板
        citationStore.open('kb');
      }
    },
  ];

  return { items, groupOrder: [convertToGroup, insertGroup, chartGroup, aiGroup] };
}
