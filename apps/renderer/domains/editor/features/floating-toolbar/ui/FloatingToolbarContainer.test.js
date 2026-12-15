// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import { CellSelection } from '@tiptap/pm/tables';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { FloatingToolbar, ToolbarMenuButton } from '@linnya/renderer-ui';
import { FloatingToolbarExtension, SUPPRESS_FLOATING_TOOLBAR_META } from '../FloatingToolbarExtension';
import { registerBlockToolbarProvider, registerCommonToolbarProvider } from '../registry';
import { floatingToolbarService } from '../service';
import FloatingToolbarContainer from './FloatingToolbarContainer.vue';

let dispose;
afterEach(() => { dispose?.(); floatingToolbarService.close(); vi.restoreAllMocks(); });

it('共享外壳保留真实 Editor 选区和格式命令，其他业务工具条仍属于外部点击', async () => {
  const editorHost = document.createElement('div');
  const toolbarHost = document.createElement('div');
  document.body.append(editorHost, toolbarHost);
  registerCommonToolbarProvider({
    name: 'shared-toolbar-integration',
    shouldShow: ({ editor }) => !editor.state.selection.empty,
    getItems: ({ editor }) => [{ id: 'bold', component: defineComponent({
      setup: () => () => h('button', { onClick: () => editor.commands.toggleBold() }, 'Bold'),
    }) }],
  });
  const editor = new Editor({ element: editorHost, extensions: [StarterKit, FloatingToolbarExtension], content: '<p>Hello world</p>' });
  // jsdom 无文本布局；只替换坐标读取，选区、插件和命令都使用生产实现。
  vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ top: 100, bottom: 120, left: 40, right: 60 });
  const app = createApp({ render: () => h('div', [
    h(FloatingToolbarContainer),
    h(FloatingToolbar, { show: true, position: { top: 20, left: 20 }, 'data-other-owner': '' }, {
      default: () => h('button', 'Other owner'),
    }),
  ]) });
  app.mount(toolbarHost);
  dispose = () => { app.unmount(); editor.destroy(); editorHost.remove(); toolbarHost.remove(); };
  editor.view.dom.focus();
  editor.commands.setTextSelection({ from: 1, to: 6 });
  await nextTick();
  const format = toolbarHost.querySelector('[data-editor-floating-toolbar] button');
  const other = toolbarHost.querySelector('[data-other-owner] button');
  if (!(format instanceof HTMLButtonElement) || !(other instanceof HTMLButtonElement)) throw new Error('Missing toolbar buttons');
  expect(format.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
  expect(floatingToolbarService.state.isOpen).toBe(true);
  format.click();
  expect(editor.state.selection.from).toBe(1);
  expect(editor.state.selection.to).toBe(6);
  expect(editor.isActive('bold')).toBe(true);
  other.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(false);
  expect(toolbarHost.querySelector('[data-other-owner] button')).toBe(other);
});

it('浮条上展开的下拉菜单在 body 里，点菜单不算点到浮条外；菜单关上后再点外面才收起浮条', async () => {
  const editorHost = document.createElement('div');
  const toolbarHost = document.createElement('div');
  const outside = document.createElement('button');
  document.body.append(editorHost, toolbarHost, outside);
  const picked = [];
  registerCommonToolbarProvider({
    name: 'shared-toolbar-menu-integration',
    shouldShow: ({ editor }) => !editor.state.selection.empty,
    getItems: () => [{ id: 'level', component: defineComponent({
      setup: () => () => h(ToolbarMenuButton, {
        label: 'Level',
        options: [{ value: 'one', text: 'One' }, { value: 'two', text: 'Two' }],
        onSelect: (value) => picked.push(value),
      }, { default: () => 'L' }),
    }) }],
  });
  const editor = new Editor({ element: editorHost, extensions: [StarterKit, FloatingToolbarExtension], content: '<p>Hello world</p>' });
  vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ top: 100, bottom: 120, left: 40, right: 60 });
  const app = createApp({ render: () => h(FloatingToolbarContainer) });
  app.mount(toolbarHost);
  dispose = () => { app.unmount(); editor.destroy(); editorHost.remove(); toolbarHost.remove(); outside.remove(); };
  editor.view.dom.focus();
  editor.commands.setTextSelection({ from: 1, to: 6 });
  await nextTick();
  const trigger = toolbarHost.querySelector('[data-editor-floating-toolbar] button[aria-label="Level"]');
  if (!(trigger instanceof HTMLButtonElement)) throw new Error('Missing menu trigger');
  trigger.click();
  await nextTick();
  const menuId = trigger.getAttribute('aria-controls');
  const option = Array.from(document.getElementById(menuId ?? '')?.querySelectorAll('.select-option') ?? [])
    .find((element) => element.textContent?.includes('Two'));
  if (!(option instanceof HTMLElement)) throw new Error('Missing menu option');
  expect(toolbarHost.contains(option)).toBe(false);
  option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  expect(floatingToolbarService.state.isOpen).toBe(true);
  option.click();
  await nextTick();
  expect(picked).toEqual(['two']);
  expect(trigger.getAttribute('aria-controls')).toBeNull();
  outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  expect(floatingToolbarService.state.isOpen).toBe(false);
});

it('编辑器未聚焦时的程序化选区不打开浮条，失焦到外部输入框时立刻关闭且后续非选区事务不再重开', async () => {
  const editorHost = document.createElement('div');
  const toolbarHost = document.createElement('div');
  const externalInput = document.createElement('input');
  document.body.append(editorHost, toolbarHost, externalInput);
  registerCommonToolbarProvider({
    name: 'focus-guard-integration',
    shouldShow: ({ editor }) => !editor.state.selection.empty,
    getItems: () => [{ id: 'bold', component: defineComponent({
      setup: () => () => h('button', 'Bold'),
    }) }],
  });
  const editor = new Editor({ element: editorHost, extensions: [StarterKit, FloatingToolbarExtension], content: '<p>Hello world</p>' });
  vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ top: 100, bottom: 120, left: 40, right: 60 });
  const app = createApp({ render: () => h(FloatingToolbarContainer) });
  app.mount(toolbarHost);
  dispose = () => { app.unmount(); editor.destroy(); editorHost.remove(); toolbarHost.remove(); externalInput.remove(); };

  // 焦点在外部输入框时（例如查找面板），程序化设置文本选区不得弹出格式气泡。
  externalInput.focus();
  editor.commands.setTextSelection({ from: 1, to: 6 });
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(false);

  // 用户在已聚焦编辑器内主动划选，工具条正常打开。
  editor.view.dom.focus();
  editor.commands.setTextSelection({ from: 2, to: 6 });
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(true);

  // 焦点移到外部输入框（如按快捷键切入查找框），工具条应立即关闭，且后续仅携带 meta 的事务不得将其重新打开。
  externalInput.focus();
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(false);

  editor.view.dispatch(editor.state.tr.setMeta('backgroundRefresh', true));
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(false);
});

it('正文已聚焦时带抑制标记的程序化定位不弹出浮条，后续用户主动划选仍正常弹出', async () => {
  const editorHost = document.createElement('div');
  const toolbarHost = document.createElement('div');
  document.body.append(editorHost, toolbarHost);
  registerCommonToolbarProvider({
    name: 'suppress-meta-integration',
    shouldShow: ({ editor }) => !editor.state.selection.empty,
    getItems: () => [{ id: 'bold', component: defineComponent({
      setup: () => () => h('button', 'Bold'),
    }) }],
  });
  const editor = new Editor({ element: editorHost, extensions: [StarterKit, FloatingToolbarExtension], content: '<p>Hello world</p>' });
  vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ top: 100, bottom: 120, left: 40, right: 60 });
  const app = createApp({ render: () => h(FloatingToolbarContainer) });
  app.mount(toolbarHost);
  dispose = () => { app.unmount(); editor.destroy(); editorHost.remove(); toolbarHost.remove(); };

  editor.view.dom.focus();
  const suppressedTr = editor.state.tr
    .setSelection(editor.state.selection.constructor.create(editor.state.doc, 1, 6))
    .setMeta(SUPPRESS_FLOATING_TOOLBAR_META, true);
  editor.view.dispatch(suppressedTr);
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(false);

  // 后续非选区事务（例如清除高亮）不得冲掉抑制状态而弹出浮条。
  editor.view.dispatch(editor.state.tr.setMeta('clearSearchHighlight', true));
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(false);

  // 用户主动重新选择文本后恢复正常显示。
  editor.commands.setTextSelection({ from: 2, to: 6 });
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(true);
});

function createRect(left, top, width, height) {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

function mountTableToolbarFixture({ editorRect, tableRect, cellRects }) {
  const pane = document.createElement('section');
  pane.className = 'document-pane';
  const shell = document.createElement('div');
  shell.className = 'document-surface__editor-shell editor-shell';
  const editorHost = document.createElement('div');
  const toolbarHost = document.createElement('div');
  shell.append(editorHost);
  pane.append(shell);
  document.body.append(pane, toolbarHost);

  vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(editorRect);
  vi.spyOn(shell, 'getBoundingClientRect').mockReturnValue(editorRect);

  registerBlockToolbarProvider('table', {
    name: 'table-placement-integration',
    shouldShow: ({ editor }) => editor.state.selection instanceof CellSelection,
    getItems: () => [{
      id: 'table-actions',
      component: defineComponent({
        setup: () => () => h('button', 'AI 填充'),
      }),
    }],
  });

  const editor = new Editor({
    element: editorHost,
    extensions: [StarterKit, Table, TableRow, TableHeader, TableCell, FloatingToolbarExtension],
    content: '<table><tbody><tr><th>测站</th><th>温度</th></tr><tr><td>北岸</td><td>23</td></tr><tr><td>南岸</td><td>21</td></tr></tbody></table>',
  });

  const tableEl = editor.view.dom.querySelector('table');
  const domCells = Array.from(editor.view.dom.querySelectorAll('th, td'));
  if (!tableEl || domCells.length !== cellRects.length) {
    throw new Error('Unexpected table DOM in test fixture');
  }
  vi.spyOn(tableEl, 'getBoundingClientRect').mockReturnValue(tableRect);
  domCells.forEach((cellEl, index) => {
    vi.spyOn(cellEl, 'getBoundingClientRect').mockReturnValue(cellRects[index]);
  });

  const app = createApp({ render: () => h(FloatingToolbarContainer) });
  app.mount(toolbarHost);
  dispose = () => {
    app.unmount();
    editor.destroy();
    pane.remove();
    toolbarHost.remove();
  };

  // 找到所有单元格在 ProseMirror 文档中的起始位置，供构造真实 CellSelection。
  const cellPositions = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'tableHeader' || node.type.name === 'tableCell') {
      cellPositions.push(pos);
    }
  });
  editor.view.dom.focus();
  return { editor, cellPositions };
}

it('表格贴近编辑区顶部时选中表头行、整列或表头单元格，工具条翻到选区下方且不进入标签栏区域', async () => {
  // 模拟顶部标签栏占 y=0..36，编辑区从 y=36 开始，表格首行紧贴编辑区顶部（y=52）。
  const editorRect = createRect(260, 36, 660, 864);
  const tableRect = createRect(300, 52, 200, 108);
  const cellRects = [
    createRect(300, 52, 100, 36),
    createRect(400, 52, 100, 36),
    createRect(300, 88, 100, 36),
    createRect(400, 88, 100, 36),
    createRect(300, 124, 100, 36),
    createRect(400, 124, 100, 36),
  ];
  const { editor, cellPositions } = mountTableToolbarFixture({ editorRect, tableRect, cellRects });

  // 1) 选中表头行（第 0 行）：上方放不下，应翻到表头行下方（>= 88），绝不进入标签栏（top >= editorRect.top）。
  editor.view.dispatch(editor.state.tr.setSelection(
    CellSelection.create(editor.state.doc, cellPositions[0], cellPositions[1]),
  ));
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(true);
  expect(floatingToolbarService.state.position.top).toBeGreaterThanOrEqual(cellRects[0].bottom);
  expect(floatingToolbarService.state.position.top).toBeGreaterThanOrEqual(editorRect.top);

  // 2) 选中整列（第 0 列）：上方同样放不下，应翻到整列选区下方（>= 160）。
  editor.view.dispatch(editor.state.tr.setSelection(
    CellSelection.create(editor.state.doc, cellPositions[0], cellPositions[4]),
  ));
  await nextTick();
  expect(floatingToolbarService.state.position.top).toBeGreaterThanOrEqual(cellRects[4].bottom);
  expect(floatingToolbarService.state.position.top).toBeGreaterThanOrEqual(editorRect.top);

  // 3) 仅选中单个表头单元格：同样不能盖住标签栏，应放到选区下方。
  editor.view.dispatch(editor.state.tr.setSelection(
    CellSelection.create(editor.state.doc, cellPositions[0], cellPositions[0]),
  ));
  await nextTick();
  expect(floatingToolbarService.state.position.top).toBeGreaterThanOrEqual(cellRects[0].bottom);
  expect(floatingToolbarService.state.position.top).toBeGreaterThanOrEqual(editorRect.top);
});

it('上方空间充足时工具条留在表上方，表顶滚出视口时优先贴选区上方，横向收拢在编辑区内', async () => {
  const editorRect = createRect(260, 36, 660, 864);
  const tableRect = createRect(300, 220, 620, 108);
  const cellRects = [
    createRect(300, 220, 310, 36),
    createRect(610, 220, 310, 36),
    createRect(300, 256, 310, 36),
    createRect(610, 256, 310, 36),
    createRect(300, 292, 310, 36),
    createRect(610, 292, 310, 36),
  ];
  const { editor, cellPositions } = mountTableToolbarFixture({ editorRect, tableRect, cellRects });

  // 表上方空间充足：选中第 2 行时工具条仍停在整张表上方，避免遮住表头。
  editor.view.dispatch(editor.state.tr.setSelection(
    CellSelection.create(editor.state.doc, cellPositions[2], cellPositions[3]),
  ));
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(true);
  expect(floatingToolbarService.state.position.top).toBeLessThan(tableRect.top);
  expect(floatingToolbarService.state.position.top).toBeGreaterThanOrEqual(editorRect.top);

  // 选中靠右单元格时，工具条不能越出编辑区右沿。
  editor.view.dispatch(editor.state.tr.setSelection(
    CellSelection.create(editor.state.doc, cellPositions[1], cellPositions[1]),
  ));
  await nextTick();
  expect(floatingToolbarService.state.isOpen).toBe(true);
  expect(floatingToolbarService.state.position.left + 210).toBeLessThanOrEqual(editorRect.right);
  expect(floatingToolbarService.state.position.left).toBeGreaterThanOrEqual(editorRect.left);
});
