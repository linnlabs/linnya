// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { FloatingToolbar, ToolbarMenuButton } from '@linnya/renderer-ui';
import { FloatingToolbarExtension, SUPPRESS_FLOATING_TOOLBAR_META } from '../FloatingToolbarExtension';
import { registerCommonToolbarProvider } from '../registry';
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
