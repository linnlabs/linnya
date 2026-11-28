// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import {
  createDocumentPreviewSurface,
  type DocumentPreviewSurface,
} from '@linnya/document-preview';
import { createReadonlyDocumentSurface } from '../orchestration/createReadonlyDocumentSurface';
it('cancels a late presentation and releases the old resources when the target changes', async () => {
  const host = document.createElement('div'),
    report = vi.fn(),
    ready = vi.fn();
  let finish: ((surface: DocumentPreviewSurface) => void) | undefined;
  const result = await createDocumentPreviewSurface({
    document,
    signal: new AbortController().signal,
    widthPx: 300,
    theme: 'light',
    preview: {
      documentId: 'doc',
      title: 'Title',
      nodeType: 'document',
      status: 'ready',
      content: {
        revisionKey: '1',
        summary: '',
        detail: { format: 'text', text: 'Visible content' },
      },
    },
  });
  const dispose = vi.spyOn(result, 'dispose');
  const surface = createReadonlyDocumentSurface({
    element: () => host,
    report,
    ready,
    build: () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  });
  const pending = surface.render(
    {
      widthPx: 300,
      theme: 'light',
      preview: {
        documentId: 'doc',
        title: 'Title',
        nodeType: 'document',
        status: 'preview_unavailable',
      },
    },
    () => true
  );
  await vi.waitFor(() => expect(finish).toBeDefined());
  expect(surface.phase.value).toBe('loading');
  surface.clear();
  finish?.(result);
  await pending;
  expect(host.childNodes).toHaveLength(0);
  expect(dispose).toHaveBeenCalledOnce();
  expect(ready).not.toHaveBeenCalled();
  const current = createReadonlyDocumentSurface({ element: () => host, report, ready });
  await current.render(
    {
      widthPx: 300,
      theme: 'light',
      preview: {
        documentId: 'doc',
        title: 'Title',
        nodeType: 'document',
        status: 'ready',
        content: {
          revisionKey: '2',
          summary: '',
          detail: { format: 'text', text: 'Current content' },
        },
      },
    },
    () => true
  );
  expect(host.textContent).toContain('Current content');
  expect(ready).toHaveBeenCalledOnce();
  current.clear();
  expect(host.childNodes).toHaveLength(0);
  expect(report).not.toHaveBeenCalled();
});

it('keeps the shown surface in place until a re-render for a new width is ready', async () => {
  const host = document.createElement('div');
  const preview = (text: string) =>
    ({
      documentId: 'doc',
      title: 'Title',
      nodeType: 'document',
      status: 'ready',
      content: { revisionKey: text, summary: '', detail: { format: 'text', text } },
    }) as const;
  let release: (() => void) | undefined;
  const surface = createReadonlyDocumentSurface({
    element: () => host,
    report: vi.fn(),
    ready: vi.fn(),
    build: async input => {
      if (input.widthPx !== 300)
        await new Promise<void>(resolve => {
          release = resolve;
        });
      const result = await createDocumentPreviewSurface(input);
      // 正文按构建信号释放自己：已显示的旧表面不能因为新一轮开始就被清空。
      input.signal.addEventListener('abort', () => result.body.replaceChildren(), { once: true });
      return result;
    },
  });
  await surface.render(
    { widthPx: 300, theme: 'light', preview: preview('Old layout') },
    () => true
  );
  const shown = surface.body.value;
  const pending = surface.render(
    { widthPx: 200, theme: 'light', preview: preview('New layout') },
    () => true
  );
  await vi.waitFor(() => expect(release).toBeDefined());
  expect(host.textContent).toContain('Old layout');
  expect(surface.body.value).toBe(shown);
  release?.();
  await pending;
  expect(host.textContent).toContain('New layout');
  expect(host.textContent).not.toContain('Old layout');
});

it('长文先交付后续排：排完才通知完成；续排失败按预览失败撤下，已被换掉的旧表面失败与当前显示无关', async () => {
  const host = document.createElement('div'),
    report = vi.fn(),
    completed = vi.fn();
  const preview = (text: string) =>
    ({
      documentId: 'doc',
      title: 'Title',
      nodeType: 'document',
      status: 'ready',
      content: { revisionKey: text, summary: '', detail: { format: 'text', text } },
    }) as const;
  // 每次构建的续排由测试决定何时排完或失败，按宽度区分是哪一次。
  const continuation = new Map<number, { finish: () => void; fail: (error: Error) => void }>();
  const surface = createReadonlyDocumentSurface({
    element: () => host,
    report,
    ready: vi.fn(),
    completed,
    build: async input => {
      const result = await createDocumentPreviewSurface(input);
      const rest = new Promise<void>((finish, fail) => {
        continuation.set(input.widthPx, { finish, fail });
      });
      return { ...result, completed: rest };
    },
  });

  await surface.render({ widthPx: 300, theme: 'light', preview: preview('First') }, () => true);
  expect(surface.phase.value).toBe('ready');
  expect(completed).not.toHaveBeenCalled();
  continuation.get(300)?.finish();
  await vi.waitFor(() => expect(completed).toHaveBeenCalledOnce());

  await surface.render({ widthPx: 200, theme: 'light', preview: preview('Second') }, () => true);
  await surface.render({ widthPx: 100, theme: 'light', preview: preview('Third') }, () => true);
  continuation.get(200)?.fail(new Error('stale continuation'));
  await Promise.resolve();
  await Promise.resolve();
  expect(surface.phase.value).toBe('ready');
  expect(host.textContent).toContain('Third');
  expect(report).not.toHaveBeenCalled();

  const failure = new Error('preview_image_resource_missing:absent');
  continuation.get(100)?.fail(failure);
  await vi.waitFor(() => expect(surface.phase.value).toBe('failed'));
  expect(host.textContent).not.toContain('Third');
  expect(surface.body.value).toBeNull();
  expect(report).toHaveBeenCalledWith(failure);
  expect(completed).toHaveBeenCalledOnce();
});
