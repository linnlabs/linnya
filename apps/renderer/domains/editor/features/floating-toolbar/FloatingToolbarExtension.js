
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from 'prosemirror-state';
import { floatingToolbarService } from './service';
import { TextSelection, AllSelection, Selection } from 'prosemirror-state';
import { CellSelection } from '@tiptap/pm/tables';
import { containsWithControlledPopups } from '@linnya/renderer-ui';

// 计算悬浮工具栏位置的基础逻辑
// 文本选区：默认放在选区首行上方，与选区起点左对齐，不挡住正在读的下一行；
// 上方放不下（选区贴着文档区顶部）时翻到选区末行下方。横向收拢在文档窗格 / 视口安全边距内。
// 表格选区：与单元格左侧对齐。
const calculatePosition = (view) => {
    const { selection } = view.state;

    if (selection.empty) return null;

    if (selection instanceof TextSelection || selection instanceof AllSelection) {
        const startPos =
          selection instanceof AllSelection ? Selection.atStart(view.state.doc).from : selection.from;
        const endPos =
          selection instanceof AllSelection ? startPos : selection.to;
        const start = view.coordsAtPos(startPos);
        const end = view.coordsAtPos(endPos);
        const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
        const pane = view.dom.closest?.('.document-pane');
        const paneRect = pane ? pane.getBoundingClientRect() : null;
        const paneLeft = paneRect ? paneRect.left : 0;
        const paneTop = paneRect ? Math.max(0, paneRect.top) : 0;
        const paneRight = paneRect ? Math.min(viewportWidth, paneRect.right) : viewportWidth;
        const paneBottom = paneRect ? Math.min(viewportHeight, paneRect.bottom) : viewportHeight;

        const APPROX_TOOLBAR_WIDTH = 380;
        const APPROX_TOOLBAR_HEIGHT = 38;
        const GAP = 8;
        const MARGIN = 8;
        const BOTTOM_RESERVE = 56;

        // 文档区顶部是标签栏，工具栏不压上去。
        const TOP_RESERVE = 44;

        const minLeft = paneLeft + MARGIN;
        const maxLeft = Math.max(minLeft, paneRight - MARGIN - APPROX_TOOLBAR_WIDTH);
        const left = Math.min(Math.max(start.left, minLeft), maxLeft);

        const aboveTop = start.top - GAP - APPROX_TOOLBAR_HEIGHT;
        const fitsAbove = aboveTop >= paneTop + TOP_RESERVE;
        const belowTop = end.bottom + GAP;
        const fitsBelow = !viewportHeight || belowTop + APPROX_TOOLBAR_HEIGHT <= paneBottom - BOTTOM_RESERVE;
        // 上下都放不下（选区比可视区还高）时贴着文档区顶部放，宁可压住选区也不出屏。
        const top = fitsAbove
          ? aboveTop
          : fitsBelow
            ? belowTop
            : paneTop + TOP_RESERVE;

        return { top, left };
    }
    
    if (selection instanceof CellSelection) {
        // 表格上沿在编辑器可见区内时放在整张表上方，不遮住任何单元格；否则放在选区首尾两格的上方。
        // 多留 6px 给骑在表格上边框的行列柄。
        const cells = [selection.$anchorCell.pos, selection.$headCell.pos]
          .map(pos => view.nodeDOM(pos))
          .filter(node => node instanceof Element);
        const rects = cells.map(node => node.getBoundingClientRect());
        if (rects.length > 0) {
            const table = cells[0].closest('table');
            const shell = view.dom.closest('.editor-shell') ?? view.dom;
            const tableTop = table ? table.getBoundingClientRect().top : null;
            const visibleTop = shell.getBoundingClientRect().top;
            const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
            const APPROX_TOOLBAR_WIDTH = 260;
            const MARGIN = 8;
            const selectionTop = Math.min(...rects.map(rect => rect.top));
            const top = tableTop !== null && tableTop - 46 >= visibleTop ? tableTop : selectionTop;
            let left = Math.min(...rects.map(rect => rect.left));
            if (left + APPROX_TOOLBAR_WIDTH > viewportWidth - MARGIN) {
              left = Math.max(MARGIN, viewportWidth - MARGIN - APPROX_TOOLBAR_WIDTH);
            }
            return { top: top - 46, left };
        }
    }

    return null;
};


class FloatingToolbarView {
  constructor(editorView, tiptapEditor) {
    this.editorView = editorView;
    this.editor = tiptapEditor;

    this.isMouseDown = false;
    this.mouseDownInsideEditor = false;
    this.selectionKeyOnMouseDown = null;

    this.handleMouseDown = this.handleMouseDown.bind(this);
    this.handleMouseUp = this.handleMouseUp.bind(this);
    this.handleDocumentMouseDown = this.handleDocumentMouseDown.bind(this);

    // 监听鼠标按下/抬起，避免在拖动选择过程中就显示工具栏
    this.editorView.dom.addEventListener('mousedown', this.handleMouseDown, true);
    window.addEventListener('mouseup', this.handleMouseUp, true);
    // 监听整个文档的点击，用于点击其它区域时关闭工具栏
    document.addEventListener('mousedown', this.handleDocumentMouseDown, true);

    this.update(editorView, null);
  }

  update(editorView) {
    // 拖拽选择过程中不显示工具栏，只在鼠标松开并确认选区后再决定是否展示
    if (this.isMouseDown && this.mouseDownInsideEditor) {
      floatingToolbarService.close();
      return;
    }

    if (!this.editor || !this.editor.isEditable) {
      floatingToolbarService.close();
      return;
    }

    const context = { editor: this.editor };
    floatingToolbarService.update(context);

    if (floatingToolbarService.state.isOpen) {
        const position = calculatePosition(editorView);
        if (position) {
            floatingToolbarService.setPosition(position);
        } else {
            floatingToolbarService.close();
        }
    }
  }

  handleMouseDown(event) {
    this.isMouseDown = true;

    const editorDOM = this.editorView?.dom;
    // 只在编辑器内部的按下，才视为“可能启动一次新的选区交互”
    this.mouseDownInsideEditor = !!(editorDOM && editorDOM.contains(event.target));

    if (!this.mouseDownInsideEditor) {
      // 如果按下发生在编辑器之外（例如 AppHeader、侧边栏），
      // 不记录选区快照，也不干预后续 mouseup（让 click-outside 逻辑单独处理）
      return;
    }

    // 记录按下时的选区，用于判断鼠标抬起后是否真的发生了“新选择”
    if (this.editorView) {
      this.selectionKeyOnMouseDown = this.getSelectionKey(this.editorView.state.selection);
    }
    // 拖动开始时立刻隐藏工具栏，避免干扰选区
    floatingToolbarService.close();
  }

  handleMouseUp() {
    // 鼠标抬起后再重新评估是否需要显示工具栏
    this.isMouseDown = false;

    // 如果这次按下并不是从编辑器内部开始的（例如点击 AppHeader 或侧边栏），
    // 那么不要在 mouseup 时做任何“按选区重新打开工具栏”的逻辑。
    if (!this.mouseDownInsideEditor) {
      this.selectionKeyOnMouseDown = null;
      return;
    }

    this.mouseDownInsideEditor = false;
    // mouseup 捕获时浏览器可能还未发 selectionchange；重复点击原选区又可能完全没有事务。
    // 两条路径没有共同的完成事件，保留跨任务读取，避免浮条读到旧选区。
    clearTimeout(this.selectionTimer);
    this.selectionTimer = setTimeout(() => {
      this.selectionTimer = null;
      if (!this.editorView) return;

      const newKey = this.getSelectionKey(this.editorView.state.selection);

      // 1) 新选区为空：直接关闭工具栏
      if (!newKey) {
        floatingToolbarService.close();
      }
      // 2) 选区未变化：视为“取消当前选区的有效性”，关闭工具栏
      else if (newKey === this.selectionKeyOnMouseDown) {
        floatingToolbarService.close();
      }
      // 3) 选区发生变化且非空：这是一次新的选择，允许根据 Provider 重新决定是否展示工具栏
      else {
        this.update(this.editorView, null);
      }

      this.selectionKeyOnMouseDown = null;
    }, 0);
  }

  // 将 ProseMirror 选区转换为一个可比较的 key，用于判断是否“发生了新的选择”
  getSelectionKey(selection) {
    if (!selection || selection.empty) return null;

    if (selection instanceof TextSelection || selection instanceof AllSelection) {
      return `text:${selection.from}-${selection.to}`;
    }

    if (selection instanceof CellSelection) {
      const anchorPos = selection.$anchorCell?.pos ?? selection.from;
      const headPos = selection.$headCell?.pos ?? selection.to;
      return `cell:${anchorPos}-${headPos}`;
    }

    return null;
  }

  // 在编辑器之外点击时关闭工具栏（但点击工具栏本身不会关闭）
  handleDocumentMouseDown(event) {
    const target = event.target;
    const editorDOM = this.editorView?.dom;

    // 点在浮动工具栏里（含它展开、移到 body 的下拉菜单）时忽略：选个标题级别、点个色块不能先把浮条关掉。
    const toolbars = document.querySelectorAll('[data-editor-floating-toolbar]');
    if (target instanceof Node && Array.from(toolbars).some((toolbar) => containsWithControlledPopups(toolbar, target))) {
      return;
    }

    // 若点击在编辑器 DOM 内部，由 ProseMirror 的 selection 更新逻辑决定是否显示/隐藏
    if (editorDOM && editorDOM.contains(target)) {
      return;
    }

    // 其它任意区域点击时，直接关闭工具栏
    floatingToolbarService.close();
  }

  destroy() {
    clearTimeout(this.selectionTimer);
    // 清理事件监听
    if (this.editorView && this.editorView.dom) {
      this.editorView.dom.removeEventListener('mousedown', this.handleMouseDown, true);
    }
    window.removeEventListener('mouseup', this.handleMouseUp, true);
    document.removeEventListener('mousedown', this.handleDocumentMouseDown, true);
  }
}

export const FloatingToolbarExtension = Extension.create({
  name: 'floatingToolbar',

  addProseMirrorPlugins() {
    const tiptapEditor = this.editor;

    if (!tiptapEditor) {
      return [];
    }

    return [
      new Plugin({
        key: new PluginKey('floatingToolbarPlugin'),
        view: (editorView) => {
          return new FloatingToolbarView(editorView, tiptapEditor);
        },
      }),
    ];
  },
});
