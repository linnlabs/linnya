
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from 'prosemirror-state';
import { floatingToolbarService } from './service';
import { TextSelection, AllSelection, Selection } from 'prosemirror-state';
import { CellSelection } from '@tiptap/pm/tables';
import { containsWithControlledPopups, createFrameBatch } from '@linnya/renderer-ui';
import {
  FLOATING_TOOLBAR_DEFAULT_GAP,
  FLOATING_TOOLBAR_TABLE_ABOVE_GAP,
  readEditorViewportBoundary,
  readMeasuredFloatingToolbarSize,
  resolveFloatingToolbarPosition,
} from './functions/floatingToolbarPosition';

/**
 * 查找跳转等程序化选区事务携带的抑制标记。
 * 携带该 meta 的事务会阻止选区格式工具条弹出，直到选区折叠或出现新的非抑制用户选区。
 */
export const SUPPRESS_FLOATING_TOOLBAR_META = 'floatingToolbarSuppressSelection';

const floatingToolbarPluginKey = new PluginKey('floatingToolbarPlugin');

const FALLBACK_TEXT_TOOLBAR_SIZE = { width: 380, height: 38 };
const FALLBACK_TABLE_TOOLBAR_SIZE = { width: 220, height: 38 };

function collectCellSelectionElements(view, selection) {
  const elements = [];
  if (typeof selection.forEachCell === 'function') {
    selection.forEachCell((_node, pos) => {
      const dom = view.nodeDOM(pos);
      if (dom instanceof Element) elements.push(dom);
    });
  }
  if (elements.length > 0) return elements;
  return [selection.$anchorCell.pos, selection.$headCell.pos]
    .map(pos => view.nodeDOM(pos))
    .filter(node => node instanceof Element);
}

// 计算悬浮工具栏位置的基础逻辑：
// 文本选区与表格选区共用同一套编辑区边界约束（上方空间充足时放上方，放不下时翻到选区下方，
// 横向收拢在编辑区安全边距内），不再对表格或标签栏写死像素偏移。
const calculatePosition = (view, toolbarElement = null) => {
    const { selection } = view.state;

    if (selection.empty) return null;

    const boundaryRect = readEditorViewportBoundary(view.dom);

    if (selection instanceof TextSelection || selection instanceof AllSelection) {
        const startPos =
          selection instanceof AllSelection ? Selection.atStart(view.state.doc).from : selection.from;
        const endPos =
          selection instanceof AllSelection ? startPos : selection.to;
        const start = view.coordsAtPos(startPos);
        const end = view.coordsAtPos(endPos);
        const toolbarSize = readMeasuredFloatingToolbarSize(FALLBACK_TEXT_TOOLBAR_SIZE, toolbarElement);

        return resolveFloatingToolbarPosition({
          selectionRect: {
            left: start.left,
            top: Math.min(start.top, end.top),
            right: Math.max(start.right, end.right),
            bottom: Math.max(start.bottom, end.bottom),
          },
          boundaryRect,
          toolbarSize,
          gap: FLOATING_TOOLBAR_DEFAULT_GAP,
        });
    }

    if (selection instanceof CellSelection) {
        // 表格上沿在编辑区可见范围且上方放得下时停在整张表上方，避免遮住单元格并避开上边框列柄；
        // 否则以选区单元格外接矩形为锚点，优先放选区上方，上方放不下时翻转到选区下方。
        const cells = collectCellSelectionElements(view, selection);
        const rects = cells.map(node => node.getBoundingClientRect());
        if (rects.length > 0) {
            const table = cells[0].closest('table');
            const tableRect = table ? table.getBoundingClientRect() : null;
            const toolbarSize = readMeasuredFloatingToolbarSize(FALLBACK_TABLE_TOOLBAR_SIZE, toolbarElement);
            const selectionRect = {
              left: Math.min(...rects.map(rect => rect.left)),
              top: Math.min(...rects.map(rect => rect.top)),
              right: Math.max(...rects.map(rect => rect.right)),
              bottom: Math.max(...rects.map(rect => rect.bottom)),
            };

            return resolveFloatingToolbarPosition({
              selectionRect,
              preferredAboveRect: tableRect,
              boundaryRect,
              toolbarSize,
              gap: FLOATING_TOOLBAR_DEFAULT_GAP,
              preferredAboveGap: FLOATING_TOOLBAR_TABLE_ABOVE_GAP,
            });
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
    this.pendingBlurTarget = null;

    this.handleMouseDown = this.handleMouseDown.bind(this);
    this.handleMouseUp = this.handleMouseUp.bind(this);
    this.handleBlurCapture = this.handleBlurCapture.bind(this);
    this.handleFocusOut = this.handleFocusOut.bind(this);
    this.handleDocumentMouseDown = this.handleDocumentMouseDown.bind(this);
    this.reposition = this.reposition.bind(this);
    this.repositionBatch = createFrameBatch(() => {
      this.reposition();
    });
    this.handleViewportChange = () => {
      if (floatingToolbarService.state.isOpen && this.isFocusWithinEditorOrToolbar(this.editorView)) {
        this.repositionBatch.request();
      }
    };

    // 监听鼠标按下/抬起，避免在拖动选择过程中就显示工具栏
    this.editorView.dom.addEventListener('mousedown', this.handleMouseDown, true);
    // 捕获阶段先记录 blur 的 relatedTarget：Tiptap 会在 blur 阶段同步派发事务触发 update()，
    // 此时浏览器尚未把 document.activeElement 切换为目标控件（如工具条按钮或受控下拉项），
    // 需要借助 pendingBlurTarget 识别焦点正移向工具条内部，避免点开下拉菜单时把浮条误关。
    this.editorView.dom.addEventListener('blur', this.handleBlurCapture, true);
    this.editorView.dom.addEventListener('focusout', this.handleFocusOut);
    window.addEventListener('mouseup', this.handleMouseUp, true);
    window.addEventListener('resize', this.handleViewportChange, { passive: true });
    document.addEventListener('scroll', this.handleViewportChange, { passive: true, capture: true });
    // 监听整个文档的点击，用于点击其它区域时关闭工具栏
    document.addEventListener('mousedown', this.handleDocumentMouseDown, true);

    this.update(editorView, null);
  }

  reposition(toolbarElement = null) {
    if (!this.editorView || !floatingToolbarService.state.isOpen) return;
    const position = calculatePosition(this.editorView, toolbarElement);
    if (position) {
      floatingToolbarService.setPosition(position);
    } else {
      floatingToolbarService.close();
    }
  }

  isNodeInsideFloatingToolbar(target) {
    if (!(target instanceof Node)) return false;
    const toolbars = document.querySelectorAll('[data-editor-floating-toolbar]');
    return Array.from(toolbars).some((toolbar) => containsWithControlledPopups(toolbar, target));
  }

  // 仅当焦点位于编辑器正文或选区工具条（含移到 body 的受控下拉面板）内时，才视为处于选区编辑上下文。
  // 焦点移至查找框、侧栏或落到 document.body 时，不允许由后台事务（如查找定位或清除高亮）弹出或残留格式工具条。
  isFocusWithinEditorOrToolbar(editorView) {
    if (editorView?.hasFocus?.()) return true;
    if (this.isNodeInsideFloatingToolbar(document.activeElement)) return true;
    return this.isNodeInsideFloatingToolbar(this.pendingBlurTarget);
  }

  handleBlurCapture(event) {
    this.pendingBlurTarget = event.relatedTarget instanceof Node ? event.relatedTarget : null;
  }

  handleFocusOut(event) {
    const relatedTarget = event.relatedTarget;
    const editorDOM = this.editorView?.dom;
    this.pendingBlurTarget = null;
    if (relatedTarget instanceof Node) {
      if ((editorDOM && editorDOM.contains(relatedTarget)) || this.isNodeInsideFloatingToolbar(relatedTarget)) {
        return;
      }
    }
    floatingToolbarService.close();
  }

  update(editorView, prevState) {
    // 拖拽选择过程中不显示工具栏，只在鼠标松开并确认选区后再决定是否展示
    if (this.isMouseDown && this.mouseDownInsideEditor) {
      floatingToolbarService.close();
      return;
    }

    if (!this.editor || !this.editor.isEditable) {
      floatingToolbarService.close();
      return;
    }

    // 查找等程序化定位选区不触发选区格式工具条（即便正文已聚焦，例如按 Mod+G 跳转匹配）。
    if (floatingToolbarPluginKey.getState(editorView.state)?.suppressed) {
      floatingToolbarService.close();
      return;
    }

    if (!this.isFocusWithinEditorOrToolbar(editorView)) {
      floatingToolbarService.close();
      return;
    }

    // 工具条已打开且文档与选区都未变化时（例如焦点从正文切入浮条自身按钮或下拉菜单触发 Tiptap blur 事务），
    // 不重复重建 provider items，避免卸载并重置正在交互的下拉菜单。
    if (
      floatingToolbarService.state.isOpen &&
      prevState &&
      prevState.doc.eq(editorView.state.doc) &&
      prevState.selection.eq(editorView.state.selection)
    ) {
      return;
    }

    const context = { editor: this.editor };
    floatingToolbarService.update(context);

    if (floatingToolbarService.state.isOpen) {
        floatingToolbarService.setRepositionHandler(this.reposition);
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
    if (this.isNodeInsideFloatingToolbar(target)) {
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
    this.repositionBatch.cancel();
    floatingToolbarService.setRepositionHandler(null);
    this.pendingBlurTarget = null;
    // 清理事件监听
    if (this.editorView && this.editorView.dom) {
      this.editorView.dom.removeEventListener('mousedown', this.handleMouseDown, true);
      this.editorView.dom.removeEventListener('blur', this.handleBlurCapture, true);
      this.editorView.dom.removeEventListener('focusout', this.handleFocusOut);
    }
    window.removeEventListener('mouseup', this.handleMouseUp, true);
    window.removeEventListener('resize', this.handleViewportChange);
    document.removeEventListener('scroll', this.handleViewportChange, { capture: true });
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
        key: floatingToolbarPluginKey,
        state: {
          init() {
            return { suppressed: false };
          },
          apply(tr, pluginState, _oldState, newState) {
            if (tr.getMeta(SUPPRESS_FLOATING_TOOLBAR_META) === true) {
              return { suppressed: true };
            }
            if (newState.selection.empty || tr.selectionSet) {
              return pluginState.suppressed ? { suppressed: false } : pluginState;
            }
            return pluginState;
          },
        },
        view: (editorView) => {
          return new FloatingToolbarView(editorView, tiptapEditor);
        },
      }),
    ];
  },
});
