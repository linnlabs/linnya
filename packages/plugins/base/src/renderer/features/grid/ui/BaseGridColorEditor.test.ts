// @vitest-environment jsdom
import type { JsonValue } from '@app/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import type { GridEditSession } from '../functions/cellEditors';
import BaseGridColorEditor from './editors/BaseGridColorEditor.vue';

const mounted: { app: App; host: HTMLElement }[] = [];
afterEach(() => {
  for (const { app, host } of mounted.splice(0)) {
    app.unmount();
    host.remove();
  }
});

function session(draftValue: JsonValue): GridEditSession {
  return {
    rowId: 'r',
    columnId: 'c',
    columnType: 'color',
    interactionMode: 'popover',
    rowIndex: 0,
    initialValue: draftValue,
    expectedVersion: 1,
    draft: '',
    draftValue,
    filterQuery: '',
    errorMessage: null,
    conflict: null,
    submitting: false,
    replaceOnEntry: false,
  };
}

async function open(stored: JsonValue) {
  const drafts = vi.fn();
  const commits = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({
    render: () =>
      h(BaseGridColorEditor, {
        session: session(stored),
        'onUpdate:draftValue': drafts,
        onCommitValue: commits,
      }),
  });
  app.mount(host);
  mounted.push({ app, host });
  await nextTick();
  const inputs = () => [...host.querySelectorAll<HTMLInputElement>('input[data-color-input]')];
  const click = async (selector: string, root: ParentNode = host) => {
    const target = root.querySelector<HTMLButtonElement>(selector);
    if (!target) throw new Error(`没有 ${selector}`);
    target.click();
    await nextTick();
    await nextTick();
  };
  const type = async (input: HTMLInputElement | undefined, value: string) => {
    if (!input) throw new Error('没有这一行');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
  };
  return { host, drafts, commits, inputs, click, type, values: () => inputs().map(i => i.value) };
}

describe('颜色列编辑', () => {
  it('空格子直接有一行可以输入，回车保存成规范色值', async () => {
    const editor = await open(null);
    expect(document.activeElement).toBe(editor.inputs()[0]);
    await editor.type(editor.inputs()[0], '1f6feb');
    editor.inputs()[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(editor.commits.mock.calls).toEqual([['#1F6FEB', 'enter']]);
  });

  it('一种颜色一行：可以添加、移除，移除最后一种就清空格子', async () => {
    const editor = await open('#1F6FEB, #F2C94C');
    expect(editor.values()).toEqual(['#1F6FEB', '#F2C94C']);
    await editor.click('[data-color-add]');
    await editor.type(editor.inputs()[2], '#0B3D91');
    expect(editor.drafts).toHaveBeenLastCalledWith('#1F6FEB, #F2C94C, #0B3D91');
    for (let left = 3; left > 0; left -= 1) await editor.click('[data-color-remove]');
    expect(editor.drafts).toHaveBeenLastCalledWith(null);
    expect(editor.values()).toEqual(['']);
  });

  it('粘贴一串色值拆成多行；有一行认不出就不能完成，草稿停在上一次认得的值', async () => {
    const editor = await open(null);
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: () => '#abc; rgb(31,111,235)' },
    });
    editor.inputs()[0]?.dispatchEvent(paste);
    await nextTick();
    expect(editor.values()).toEqual(['#AABBCC', '#1F6FEB']);

    await editor.type(editor.inputs()[1], '#1F6');
    await editor.type(editor.inputs()[1], '#1F6F');
    expect(editor.drafts).toHaveBeenLastCalledWith('#AABBCC, #11FF66');
    expect(editor.host.querySelector('[role="alert"]')).not.toBeNull();
    expect(editor.host.querySelector<HTMLButtonElement>('[data-popover-confirm]')?.disabled).toBe(true);
  });

  it('点色块打开自定义颜色：取消不改，应用只改这一行', async () => {
    const editor = await open('#1F6FEB, #F2C94C');
    const picker = () => document.querySelector<HTMLElement>('[data-color-picker]:not([inert])');
    await editor.click('[data-color-pick]');
    const opened = picker();
    if (!opened) throw new Error('没有打开自定义颜色');
    await editor.type(opened.querySelector<HTMLInputElement>('input:not([type="range"])') ?? undefined, '#112233');
    expect(editor.drafts).not.toHaveBeenCalled();
    const [, apply] = [...opened.querySelectorAll('button')];
    apply?.click();
    await nextTick();
    expect(editor.values()).toEqual(['#112233', '#F2C94C']);
    expect(editor.drafts.mock.calls).toEqual([['#112233, #F2C94C']]);
    await nextTick();
    expect(document.activeElement).toBe(editor.inputs()[0]);
  });
});
