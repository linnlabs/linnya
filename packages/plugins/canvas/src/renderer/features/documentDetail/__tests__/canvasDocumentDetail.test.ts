// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, render } from 'vue';
import {
  registerMessageCatalogs,
  unregisterMessageCatalogOwner,
  useLocalization,
} from '@app/localization';
import { CanvasDocumentCardSchema, type CanvasRectangle } from '@plugin/canvas/shared';
import type { CanvasDocumentDetailPort } from '../definitions/documentDetail';
import { createCanvasDocumentDetail } from '../orchestration/createCanvasDocumentDetail';
import { canvasDocumentDetailTarget } from '../functions/canvasDocumentDetailTarget';
import { installCanvasDocumentGestures } from '../orchestration/installCanvasDocumentGestures';
import CanvasDocumentDetail from '../ui/CanvasDocumentDetail.vue';
import { CANVAS_MESSAGE_CATALOG } from '../../localization/definitions/canvasMessageCatalog';

beforeEach(() => {
  setActivePinia(createPinia());
  registerMessageCatalogs(CANVAS_MESSAGE_CATALOG);
});
afterEach(() => {
  unregisterMessageCatalogOwner(CANVAS_MESSAGE_CATALOG.owner);
  vi.restoreAllMocks();
});

function card() {
  return CanvasDocumentCardSchema.parse({
    id: 'c1',
    type: 'document',
    schemaVersion: 1,
    revision: 1,
    order: 'a0',
    locked: false,
    color: 'white',
    createdBy: { kind: 'user', conversationId: null, runId: null },
    updatedBy: { kind: 'user', conversationId: null, runId: null },
    createdAt: 0,
    updatedAt: 0,
    x: 0,
    y: 0,
    width: 280,
    height: 180,
    parentId: null,
    data: { documentId: 'target' },
  });
}
function port(): CanvasDocumentDetailPort {
  return {
    prepare: vi.fn(async (): Promise<'ready' | 'unavailable'> => 'ready'),
    mount: vi.fn(async input => {
      input.onReady?.();
      return vi.fn();
    }),
    visible: vi.fn(),
    focus: vi.fn(),
    context: vi.fn(async () => {}),
    navigate: vi.fn(),
    press: vi.fn(),
  };
}
// jsdom 没有 PointerEvent；手势只读坐标、按键和 pointerId。
function pointer(target: Element, type: string, x: number, y: number, init: MouseEventInit = {}) {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  target.dispatchEvent(event);
  return event;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { resolve, promise };
}

describe('单张近景文档详情', () => {
  it('框选、远景、正文编辑和缺项目时不创建详情，锁定卡仍可只读', () => {
    const input = {
      cards: [card()],
      zoom: 1,
      editing: false,
      projectId: 'project',
      dismissed: null,
    };
    expect(canvasDocumentDetailTarget(input)?.id).toBe('c1');
    expect(canvasDocumentDetailTarget({ ...input, cards: [{ ...card(), locked: true }] })?.id).toBe(
      'c1'
    );
    for (const change of [
      { zoom: 0.74 },
      { editing: true },
      { projectId: null },
      { cards: [card(), card()] },
      { dismissed: card().id },
    ])
      expect(canvasDocumentDetailTarget({ ...input, ...change })).toBeNull();
  });
  it('先等当前倍率精确位图，再由Host挂载，只在挂载成功后隐藏位图', async () => {
    const prepared = deferred<'ready' | 'unavailable'>(),
      mounted = deferred<() => void>(),
      host = port(),
      release = vi.fn();
    host.prepare = () => prepared.promise;
    host.mount = vi.fn(() => mounted.promise);
    const element = document.createElement('div'),
      detail = createCanvasDocumentDetail({
        card: card(),
        projectId: 'project',
        element,
        port: host,
      });
    const waiting = detail.mount();
    expect(host.mount).not.toHaveBeenCalled();
    prepared.resolve('ready');
    await Promise.resolve();
    expect(host.mount).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: 'target', projectId: 'project', element })
    );
    expect(host.visible).not.toHaveBeenCalled();
    mounted.resolve(release);
    await waiting;
    expect(host.visible).not.toHaveBeenCalled();
    vi.mocked(host.mount).mock.calls[0][0].onReady?.();
    expect(host.visible).toHaveBeenLastCalledWith(card().id, true);
    expect(detail.state.ready.value).toBe(true);
    detail.dispose();
    detail.dispose();
    expect(release).toHaveBeenCalledTimes(1);
    expect(host.visible).toHaveBeenLastCalledWith(card().id, false);
  });
  it('切卡/关闭发生在准备中时不挂载；懒加载迟到时只释放自身挂载', async () => {
    const prepared = deferred<'ready' | 'unavailable'>(),
      host = port();
    host.prepare = () => prepared.promise;
    const detail = createCanvasDocumentDetail({
      card: card(),
      projectId: 'project',
      element: document.createElement('div'),
      port: host,
    });
    const waiting = detail.mount();
    detail.dispose();
    prepared.resolve('ready');
    await waiting;
    expect(host.mount).not.toHaveBeenCalled();
    const mounted = deferred<() => void>(),
      release = vi.fn(),
      lateHost = port();
    lateHost.mount = () => mounted.promise;
    const late = createCanvasDocumentDetail({
      card: card(),
      projectId: 'project',
      element: document.createElement('div'),
      port: lateHost,
    });
    const pending = late.mount();
    await Promise.resolve();
    late.dispose();
    mounted.resolve(release);
    await pending;
    expect(release).toHaveBeenCalledTimes(1);
    expect(lateHost.visible).not.toHaveBeenCalledWith(card().id, true);
  });
  it('精确位图不可用仍静默显示详情；权限拒绝保留封面并显示正式错误', async () => {
    const host = port();
    host.prepare = async () => 'unavailable';
    const detail = createCanvasDocumentDetail({
      card: card(),
      projectId: 'project',
      element: document.createElement('div'),
      port: host,
    });
    await detail.mount();
    expect(detail.state.ready.value).toBe(true);
    expect(detail.state.notice.value).toBeNull();
    detail.dispose();
    const denied = port();
    denied.mount = async () => {
      // Host 对用户可展示的失败使用这个名称，消息已按当前语言生成。
      throw Object.assign(new Error('文档已删除或不在当前项目，无法预览'), {
        name: 'DocumentPreviewUserError',
      });
    };
    const failure = createCanvasDocumentDetail({
      card: card(),
      projectId: 'project',
      element: document.createElement('div'),
      port: denied,
    });
    await failure.mount();
    expect(failure.state.ready.value).toBe(false);
    expect(failure.state.notice.value).toBe('文档已删除或不在当前项目，无法预览');
    expect(denied.visible).not.toHaveBeenCalled();
    failure.dispose();
  });
  it('其他挂载失败只进日志，界面按当前语言显示通用提示，不出现内部报错', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const internal = new Error(
      'ECONNRESET: plugin://host/preview/ReadonlyPreview.js failed to load'
    );
    const broken = port();
    broken.mount = async () => {
      throw internal;
    };
    const show = async () => {
      const detail = createCanvasDocumentDetail({
        card: card(),
        projectId: 'project',
        element: document.createElement('div'),
        port: broken,
      });
      await detail.mount();
      expect(detail.state.ready.value).toBe(false);
      const notice = detail.state.notice.value;
      detail.dispose();
      return notice;
    };
    expect(await show()).toBe('无法预览此文档，请稍后重试。');
    useLocalization().changeLocale('en-US');
    expect(await show()).toBe('Unable to preview this document. Please try again later.');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.every(call => call.includes(internal))).toBe(true);
  });
  it('只有名称为 DocumentPreviewUserError 的失败才直接展示其消息', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lookalike = port();
    lookalike.mount = async () => {
      throw Object.assign(new Error('内部：IPC channel closed'), { name: 'TypeError' });
    };
    const detail = createCanvasDocumentDetail({
      card: card(),
      projectId: 'project',
      element: document.createElement('div'),
      port: lookalike,
    });
    await detail.mount();
    expect(detail.state.notice.value).toBe('无法预览此文档，请稍后重试。');
    const text = port();
    text.mount = async () => {
      throw 'plain string failure';
    };
    const plain = createCanvasDocumentDetail({
      card: card(),
      projectId: 'project',
      element: document.createElement('div'),
      port: text,
    });
    await plain.mount();
    expect(plain.state.notice.value).toBe('无法预览此文档，请稍后重试。');
  });
  it('普通滚动保留详情，捏合缩放交给相机；按钮Space不被劫持', () => {
    const element = document.createElement('section'),
      button = document.createElement('button');
    element.append(button);
    document.body.append(element);
    const host = port(),
      navigate = host.navigate,
      remove = installCanvasDocumentGestures(element, host);
    const scroll = new WheelEvent('wheel', { deltaY: 30, bubbles: true, cancelable: true });
    element.dispatchEvent(scroll);
    expect(scroll.defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    const zoom = new WheelEvent('wheel', {
      ctrlKey: true,
      deltaY: 30,
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(zoom);
    expect(zoom.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ kind: 'zoom', deltaY: 30 }));
    const space = new KeyboardEvent('keydown', {
      code: 'Space',
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    button.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(false);
    remove();
    element.remove();
  });
  it('左键按在正文上交给画布拖卡；按在标题按钮上先留给按钮点击，移过3像素才交给画布；Space与中键仍平移', () => {
    const element = document.createElement('section'),
      paragraph = document.createElement('p'),
      title = document.createElement('button');
    element.append(title, paragraph);
    document.body.append(element);
    element.setPointerCapture = vi.fn();
    element.hasPointerCapture = () => false;
    const host = port(),
      remove = installCanvasDocumentGestures(element, host);

    const body = pointer(paragraph, 'pointerdown', 10, 10);
    expect(host.press).toHaveBeenCalledWith(body);
    pointer(paragraph, 'pointerup', 40, 10);

    // 点标题（抖动不到3像素）：画布不接手，按钮自己收到点击去打开文档。
    pointer(title, 'pointerdown', 20, 20);
    pointer(title, 'pointermove', 21, 21);
    pointer(title, 'pointerup', 21, 21);
    expect(host.press).toHaveBeenCalledTimes(1);
    // 按住标题拖：越过阈值时把当初那次按下交给画布，从按下点起算。
    const grab = pointer(title, 'pointerdown', 20, 20);
    expect(grab.defaultPrevented).toBe(false);
    pointer(title, 'pointermove', 24, 20);
    expect(host.press).toHaveBeenLastCalledWith(grab);
    pointer(title, 'pointerup', 60, 20);

    pointer(paragraph, 'pointerdown', 10, 10, { button: 1 });
    pointer(paragraph, 'pointermove', 15, 12);
    pointer(paragraph, 'pointerup', 15, 12);
    expect(host.navigate).toHaveBeenLastCalledWith({ kind: 'pan', dx: 5, dy: 2 });
    paragraph.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true })
    );
    pointer(paragraph, 'pointerdown', 10, 10);
    pointer(paragraph, 'pointermove', 13, 18);
    expect(host.navigate).toHaveBeenLastCalledWith({ kind: 'pan', dx: 3, dy: 8 });
    expect(host.press).toHaveBeenCalledTimes(2);
    remove();
    element.remove();
  });
  it('真实只读覆盖层承接Host正文，Esc回焦，卸载释放Host实例和活DOM槽', async () => {
    const host = port(),
      release = vi.fn(),
      close = vi.fn();
    host.mount = async input => {
      const paragraph = document.createElement('p');
      paragraph.textContent = '只读正文';
      input.element.append(paragraph);
      input.onReady?.();
      return release;
    };
    const root = document.createElement('div');
    document.body.append(root);
    const app = createApp(CanvasDocumentDetail, {
      card: card(),
      camera: { x: 10, y: 20, zoom: 1 },
      projectId: 'project',
      title: '项目文档',
      port: host,
      onClose: close,
    });
    app.mount(root);
    await Promise.resolve();
    await Promise.resolve();
    await nextTick();
    expect(root.textContent).toContain('只读正文');
    expect(root.querySelector('[contenteditable]')).toBeNull();
    expect(host.visible).toHaveBeenCalledWith(card().id, true);
    const shortcut = vi.fn();
    root.addEventListener('keydown', shortcut);
    root
      .querySelector('section')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    expect(shortcut).toHaveBeenCalledOnce();
    root
      .querySelector('section')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(shortcut).toHaveBeenCalledOnce();
    root
      .querySelector('section')
      ?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    expect(close).toHaveBeenCalledTimes(1);
    expect(host.focus).toHaveBeenCalledTimes(1);
    const body = root.querySelector('p');
    const menu = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 50,
    });
    body?.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    expect(host.context).toHaveBeenCalledWith(card().id, { x: 40, y: 50 });
    // 按住正文交给画布（拖动移动卡片，双击由画布打开文档），焦点不留在详情上，拖完 Cmd+Z 能撤销；
    // 图片、链接的原生拖放不能抢走这次拖动。
    const press = body ? pointer(body, 'pointerdown', 40, 50) : null;
    expect(host.press).toHaveBeenCalledWith(press);
    expect(press?.defaultPrevented).toBe(true);
    const native = new Event('dragstart', { bubbles: true, cancelable: true });
    body?.dispatchEvent(native);
    expect(native.defaultPrevented).toBe(true);
    app.unmount();
    expect(release).toHaveBeenCalledTimes(1);
    expect(host.visible).toHaveBeenLastCalledWith(card().id, false);
    root.remove();
  });
  it('只改高度不重排，松手立即放开正文高度', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const props = {
      card: card(),
      camera: { x: 0, y: 0, zoom: 1 },
      projectId: 'project',
      port: port(),
      frame: { x: 0, y: 0, width: 280, height: 120 } as CanvasRectangle | null,
    };
    render(h(CanvasDocumentDetail, props), root);
    await nextTick();
    render(
      h(CanvasDocumentDetail, { ...props, frame: null, card: { ...card(), height: 120 } }),
      root
    );
    await nextTick();
    expect(root.querySelector<HTMLElement>('.canvas-document-detail-body')?.style.height).toBe('');
    render(null, root);
    root.remove();
  });
  it('改尺寸拖动中外框跟随新尺寸，正文保持存储尺寸的旧排版，新排版就绪后恢复填满', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const host = port();
    let rendered: (() => void) | undefined;
    host.mount = async input => {
      rendered = input.onReady;
      input.onReady?.();
      return () => {};
    };
    const props = {
      card: card(),
      camera: { x: 0, y: 0, zoom: 1 },
      projectId: 'project',
      port: host,
      frame: { x: 0, y: 0, width: 160, height: 120 } as CanvasRectangle | null,
    };
    render(h(CanvasDocumentDetail, props), root);
    await nextTick();
    await vi.waitFor(() => expect(rendered).toBeDefined());
    await nextTick();
    const section = root.querySelector<HTMLElement>('section'),
      body = root.querySelector<HTMLElement>('.canvas-document-detail-body');
    expect([section?.style.width, section?.style.height]).toEqual(['160px', '120px']);
    expect([body?.style.width, body?.style.height, body?.style.flexGrow]).toEqual([
      '280px',
      '180px',
      '0',
    ]);
    render(
      h(CanvasDocumentDetail, {
        ...props,
        card: { ...card(), revision: 2, width: 160, height: 120 },
        frame: null,
      }),
      root
    );
    await nextTick();
    expect([section?.style.width, section?.style.height]).toEqual(['160px', '120px']);
    // 宽度放开给重排量取；高度等新排版就绪，旧排版不先露出原来裁掉的部分。
    expect([body?.style.width, body?.style.height]).toEqual(['', '180px']);
    rendered?.();
    await nextTick();
    expect(body?.style.height).toBe('');
    render(null, root);
    root.remove();
  });
  it('挂载失败时正文槽不保持旧尺寸，提示留在改尺寸后的纸面内', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const root = document.createElement('div');
    document.body.append(root);
    const broken = port();
    broken.mount = async () => {
      throw new Error('internal');
    };
    const props = {
      card: card(),
      camera: { x: 0, y: 0, zoom: 1 },
      projectId: 'project',
      port: broken,
      frame: { x: 0, y: 0, width: 150, height: 240 } as CanvasRectangle | null,
    };
    render(h(CanvasDocumentDetail, props), root);
    await vi.waitFor(() =>
      expect(root.querySelector('.canvas-document-detail-notice')).not.toBeNull()
    );
    const notice = root.querySelector('.canvas-document-detail-notice');
    // 卡片小到放不下整句时，悬停仍可读到完整提示。
    expect(notice?.getAttribute('title')).toBe(notice?.textContent?.trim());
    const body = root.querySelector<HTMLElement>('.canvas-document-detail-body');
    // 拖动预览与落地后都没有正文可等，不能让旧尺寸的正文槽把提示挤出纸面。
    expect([body?.style.flex, body?.style.width, body?.style.height]).toEqual(['', '', '']);
    render(
      h(CanvasDocumentDetail, {
        ...props,
        card: { ...card(), revision: 2, width: 150 },
        frame: null,
      }),
      root
    );
    await nextTick();
    expect([body?.style.flex, body?.style.width, body?.style.height]).toEqual(['', '', '']);
    expect(root.querySelector('.canvas-document-detail-notice')).not.toBeNull();
    render(null, root);
    root.remove();
  });
  it('失败提示在纸面内换行显示：让出纸边、带内边距、居中，长文本不溢出也不被裁掉', () => {
    // jsdom 不做排版；这里钉住保证布局的声明，真实换行与裁切由桌面探针截图验收。
    const css = readFileSync(resolve(import.meta.dirname, '../../../styles/canvas.css'), 'utf8');
    const rule = /\.canvas-document-detail-notice\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const declarations = new Map(
      [...rule.matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [
        name,
        value.replace(/\s+/g, ' ').trim(),
      ])
    );
    // 外框被 clip-path 内缩一圈纸边，横向与底部内边距必须包含这一圈。
    expect(declarations.get('padding')?.match(/--canvas-card-inset/g)).toHaveLength(2);
    expect(declarations.get('text-align')).toBe('center');
    expect(declarations.get('overflow-wrap')).toBe('anywhere');
    expect(declarations.get('box-sizing')).toBe('border-box');
    // 不被 flex 压缩，也不超过卡片高度；放不下时内部滚动。
    expect(declarations.get('flex')).toBe('none');
    expect(declarations.get('max-height')).toBe('100%');
    expect(declarations.get('overflow-y')).toBe('auto');
    expect(css).toMatch(
      /\.canvas-document-detail\s*\{[^}]*clip-path:\s*inset\(var\(--canvas-card-inset\)/
    );
  });
});
