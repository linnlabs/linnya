// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  registerMessageCatalogs,
  unregisterMessageCatalogOwner,
  useLocalizationStore,
} from '@app/localization';
import { CanvasTextCardSchema } from '@plugin/canvas/shared';
import { CANVAS_CLIPBOARD_MIME, installCanvasClipboard } from '..';
import type { CanvasClipboardPort } from '../definitions/canvasClipboardPort';
import { CANVAS_MESSAGE_CATALOG, canvasUserMessage } from '../../localization';
const card = CanvasTextCardSchema.parse({
  id: 'c1',
  type: 'text',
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
  data: {
    contentVersion: 1,
    content: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '粗体', marks: [{ type: 'bold' }] }] },
      ],
    },
  },
});
class Item {
  constructor(readonly values: Record<string, Blob | Promise<Blob>>) {}
  get types() {
    return Object.keys(this.values);
  }
  async getType(type: string) {
    const value = await this.values[type];
    if (!value) throw new Error('missing format');
    return value;
  }
}
beforeEach(() => {
  setActivePinia(createPinia());
  registerMessageCatalogs(CANVAS_MESSAGE_CATALOG);
});
afterEach(() => {
  unregisterMessageCatalogOwner(CANVAS_MESSAGE_CATALOG.owner);
  vi.unstubAllGlobals();
});
function fixture() {
  let contents: Item[] = [];
  vi.stubGlobal('ClipboardItem', Item);
  vi.stubGlobal('Blob', NodeBlob);
  const write = vi.fn(async (items: Item[]) => {
    await Promise.all(items.flatMap(item => item.types.map(type => item.getType(type))));
    contents = items;
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { write, read: async () => contents },
  });
  const host = document.createElement('div');
  const requestWindowPaste = vi.fn<CanvasClipboardPort['requestWindowPaste']>(async () => ({
    ok: true,
  }));
  const port: CanvasClipboardPort = {
    canHandle: () => true,
    canWrite: () => true,
    read: () => [card],
    pastePoint: vi.fn(() => ({ x: 100, y: 100 })),
    requestWindowPaste,
    prepare: async () => ({ elements: [card], text: '**粗体**' }),
    pasteElements: vi.fn(),
    pasteText: vi.fn(),
    pasteImages: vi.fn(),
    cut: vi.fn(),
    fail: vi.fn(),
  };
  const clipboard = installCanvasClipboard(host, port);
  return { clipboard, host, port, requestWindowPaste, write, contents: () => contents };
}
it('同一次复制保留子图与Markdown，剪切等剪贴板成功后只删除冻结版本', async () => {
  const f = fixture();
  await f.clipboard.cut();
  const item = f.contents()[0];
  expect(item?.types).toContain(`web ${CANVAS_CLIPBOARD_MIME}`);
  expect(f.port.cut).toHaveBeenCalledExactlyOnceWith([card]);
  expect(await (await item?.getType('text/plain'))?.text()).toBe('**粗体**');
  await f.clipboard.paste();
  expect(f.port.pasteElements).toHaveBeenCalledWith([card], { x: 100, y: 100 });
  f.clipboard.dispose();
});
it('复制读取失效或剪贴板拒绝时不删除原卡，关闭后等待中的剪切也不写文档', async () => {
  const f = fixture();
  f.port.prepare = async () => {
    throw new Error('画布已变化');
  };
  await expect(f.clipboard.cut()).rejects.toThrow('画布已变化');
  expect(f.port.cut).not.toHaveBeenCalled();
  let finish!: (value: { elements: readonly (typeof card)[]; text: string }) => void;
  f.port.prepare = () =>
    new Promise(resolve => {
      finish = resolve;
    });
  const pending = f.clipboard.cut();
  f.clipboard.dispose();
  finish({ elements: [card], text: '最新' });
  await pending;
  expect(f.port.cut).not.toHaveBeenCalled();
});
it('只读仍可复制，等待期间转只读的剪切只复制不删除，粘贴也不写入', async () => {
  const f = fixture();
  f.port.canWrite = () => false;
  await f.clipboard.copy();
  expect(f.write).toHaveBeenCalledOnce();
  await expect(f.clipboard.cut()).rejects.toThrow('只读');
  await expect(f.clipboard.paste()).rejects.toThrow('只读');
  expect(f.port.cut).not.toHaveBeenCalled();
  f.port.canWrite = () => true;
  f.port.prepare = async () => {
    f.port.canWrite = () => false;
    return { elements: [card], text: '正文' };
  };
  await expect(f.clipboard.cut()).rejects.toThrow('原卡已保留');
  expect(f.port.cut).not.toHaveBeenCalled();
  f.clipboard.dispose();
});
const reading = (write: unknown, read: () => Promise<unknown>) =>
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write, read } });
it('粘贴失败不把浏览器原文或校验明细给用户，并跟随界面语言', async () => {
  const f = fixture();
  const denied = () =>
    Promise.reject(new DOMException('Read permission denied.', 'NotAllowedError'));
  const invalid = async () => [
    {
      types: [`web ${CANVAS_CLIPBOARD_MIME}`],
      getType: async () => new NodeBlob(['{"version":2,"elements":[]}']),
    },
  ];
  reading(f.write, denied);
  await expect(f.clipboard.paste()).rejects.toThrow('无法读取剪贴板，请回到此窗口后重新粘贴。');
  const deniedFailure = await f.clipboard.paste().catch((error: unknown) => error);
  expect(canvasUserMessage(deniedFailure)).toBe('无法读取剪贴板，请回到此窗口后重新粘贴。');
  reading(f.write, invalid);
  await expect(f.clipboard.paste()).rejects.toThrow('此内容暂不支持粘贴到画布。');
  expect(f.port.pasteElements).not.toHaveBeenCalled();
  useLocalizationStore().setCurrentLocale('en-US');
  reading(f.write, denied);
  await expect(f.clipboard.paste()).rejects.toThrow('Could not read the clipboard.');
  reading(f.write, invalid);
  await expect(f.clipboard.paste()).rejects.toThrow('This content cannot be pasted');
  f.clipboard.dispose();
});
it('菜单粘贴只触发一次宿主粘贴，真实粘贴事件沿用右键点且只处理一次', async () => {
  const f = fixture();
  await f.clipboard.copy();
  f.requestWindowPaste.mockImplementation(async () => {
    f.host.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }));
    return { ok: true as const };
  });
  await f.clipboard.triggerPaste({ x: 240, y: 180 });
  await vi.waitFor(() => {
    expect(f.port.pasteElements).toHaveBeenCalledExactlyOnceWith([card], { x: 240, y: 180 });
  });
  expect(f.requestWindowPaste).toHaveBeenCalledOnce();
  expect(f.port.pastePoint).not.toHaveBeenCalled();
  f.clipboard.dispose();
});
it('触发粘贴失败给出准确说明，不影响后续用键盘粘贴', async () => {
  const f = fixture();
  f.requestWindowPaste.mockResolvedValueOnce({ ok: false, reason: 'window_not_focused' });
  const focusedFailure = await f.clipboard
    .triggerPaste({ x: 1, y: 2 })
    .catch((error: unknown) => error);
  expect(canvasUserMessage(focusedFailure)).toBe(
    'Linnya 窗口不在前台，无法粘贴。请切换回此窗口后重试。'
  );
  expect(f.port.pasteElements).not.toHaveBeenCalled();
  useLocalizationStore().setCurrentLocale('en-US');
  f.requestWindowPaste.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
  await expect(f.clipboard.triggerPaste()).rejects.toThrow('Paste failed. Please try again.');
  await f.clipboard.copy();
  f.requestWindowPaste.mockClear();
  f.host.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => {
    expect(f.port.pasteElements).toHaveBeenCalledExactlyOnceWith([card], { x: 100, y: 100 });
  });
  expect(f.requestWindowPaste).not.toHaveBeenCalled();
  f.clipboard.dispose();
});
it('写入被浏览器拒绝时翻译文案且不删除原卡，产品失败原样保留', async () => {
  const f = fixture();
  f.write.mockRejectedValueOnce(new DOMException('Write permission denied.', 'NotAllowedError'));
  await expect(f.clipboard.cut()).rejects.toThrow('无法写入剪贴板，请回到此窗口后重新复制。');
  expect(f.port.cut).not.toHaveBeenCalled();
  f.write.mockRejectedValueOnce(new Error('画布已变化'));
  await expect(f.clipboard.copy()).rejects.toThrow('画布已变化');
  f.clipboard.dispose();
});
