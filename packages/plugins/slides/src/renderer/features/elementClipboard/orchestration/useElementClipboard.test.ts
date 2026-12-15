import { makePresentationView } from '../../../../shared/presentationViewSnapshot/testing/viewFixture';
import { useSlidesManualSelectionStore } from '../../manualEditing/selection';
// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { describe, expect, it, vi } from 'vitest';
import type { SlidesInsertedObject } from '@plugin/slides/shared';
import { installTestPresentation } from '../../documentRuntime/testing/installTestPresentation';
import { provideManualEditSubmission, type ManualEditIntent, type ManualEditSubmissionPort } from '../../manualEditing/submission';
import { useSlidesElementClipboardStore } from '../store/slidesElementClipboardStore';
import { createElementClipboard } from './useElementClipboard';
import { provideElementClipboard, useElementClipboard } from '../ports/elementClipboard';
import { slidesApi } from '../../../services/slidesApi';
import { useSlidesManualSubmissionStore } from '../../manualEditing/submission';
import { MANUAL_EDITING_MESSAGE_CATALOG } from '../../manualEditing/definitions/manualEditingMessageCatalog';
import { SLIDES_BACKEND_FAILURE_MESSAGES } from '../../../shared/backendFailureMessages';
import { SlidesIpcError } from '@plugin/slides/shared/ipc';
import { registerMessageCatalogs, useLocalizationStore } from '@/app/localization';

const copied: SlidesInsertedObject = { kind: 'shape', editKey: 'badge', geometry: 'rect', fill: '#2563EB', content: '', box: { x: 1, y: 1, w: 2, h: 1 } };
vi.mock('../../../services/slidesApi', () => ({ slidesApi: { copyObjects: vi.fn(async () => [copied]) } }));

function mountClipboard() {
  setActivePinia(createPinia());
  installTestPresentation({ documentId: 'deck', ...makePresentationView('deck', 1) });
  const manualSelection = useSlidesManualSelectionStore();
  const intents: ManualEditIntent[] = [];
  const port: ManualEditSubmissionPort = {
    enqueue: intent => { intents.push(intent); return { clientOperationId: crypto.randomUUID(), settled: new Promise(() => {}) }; },
    flush: async () => {}, refreshPresentation: async () => {},
  };
  let clipboard: ReturnType<typeof useElementClipboard> | undefined;
  const Child = defineComponent({ setup() { clipboard = useElementClipboard(); return () => null; } });
  createApp(defineComponent({ setup() { provideManualEditSubmission(port); provideElementClipboard(createElementClipboard(port)); return () => h(Child); } })).mount(document.createElement('div'));
  if (!clipboard) throw new Error('Clipboard was not mounted');
  return { clipboard, intents, manual: manualSelection };
}

function insertedBoxes(intents: readonly ManualEditIntent[]) {
  return intents.map(intent => intent.operation.op === 'insert_objects' ? intent.operation.objects[0]?.box.x : undefined);
}

describe('useElementClipboard', () => {
  it('cascades repeated pastes instead of stacking them on one spot', async () => {
    const { clipboard, intents } = mountClipboard();
    useSlidesElementClipboardStore().write({ documentId: 'deck', objects: [copied] });
    await nextTick();
    clipboard.paste(); clipboard.paste();
    expect(insertedBoxes(intents)).toEqual([1.2, 1.4]);
    expect(intents[0]?.clipboardAction).toBe('paste');
  });

  it('duplicates the selection without replacing what the user copied', async () => {
    const { clipboard, intents, manual } = mountClipboard();
    const store = useSlidesElementClipboardStore();
    const earlier = { documentId: 'deck', objects: [{ ...copied, editKey: 'earlier', box: { x: 5, y: 3, w: 2, h: 1 } }] };
    store.write(earlier);
    manual.selectTargets([{ elementId: 'badge', nodeKind: 'shape', targetKind: 'shape', capabilities: ['copy'], authoringRef: { slideKey: 'overview', editKey: 'badge' }, authoringAncestorRefs: [], bounds: { x: 1, y: 1, w: 2, h: 1 }, polygon: [], translationElementIds: ['badge'] }]);
    await clipboard.duplicate();
    expect(insertedBoxes(intents)).toEqual([1.2]);
    expect(intents[0]?.clipboardAction).toBe('duplicate');
    expect(store.content).toBe(earlier);
  });

  it('does not land the first paste on a duplicate made from the copied object', async () => {
    const { clipboard, intents, manual } = mountClipboard();
    const store = useSlidesElementClipboardStore();
    store.write({ documentId: 'deck', objects: [copied] });
    manual.selectTargets([{ elementId: 'badge', nodeKind: 'shape', targetKind: 'shape', capabilities: ['copy'], authoringRef: { slideKey: 'overview', editKey: 'badge' }, authoringAncestorRefs: [], bounds: { x: 1, y: 1, w: 2, h: 1 }, polygon: [], translationElementIds: ['badge'] }]);
    await clipboard.duplicate();
    clipboard.paste(); clipboard.paste();
    expect(insertedBoxes(intents).map(x => x?.toFixed(4))).toEqual(['1.2000', '1.4000', '1.6000']);
    expect(intents.map(intent => intent.clipboardAction)).toEqual(['duplicate', 'paste', 'paste']);
  });

  it('explains a failed copy in the interface language and keeps the backend text out of the banner', async () => {
    const { clipboard, manual } = mountClipboard();
    registerMessageCatalogs(MANUAL_EDITING_MESSAGE_CATALOG);
    registerMessageCatalogs(SLIDES_BACKEND_FAILURE_MESSAGES);
    useLocalizationStore().setCurrentLocale('en-US');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    manual.selectTargets([{ elementId: 'badge', nodeKind: 'shape', targetKind: 'shape', capabilities: ['copy'], authoringRef: { slideKey: 'overview', editKey: 'badge' }, authoringAncestorRefs: [], bounds: { x: 1, y: 1, w: 2, h: 1 }, polygon: [], translationElementIds: ['badge'] }]);

    vi.mocked(slidesApi.copyObjects).mockRejectedValueOnce(new SlidesIpcError('文稿已变化，请重新复制。', {
      failureKind: 'application',
      userMessage: { key: 'slides.backendError.copyDocumentChanged', diagnostic: '文稿已变化，请重新复制。' },
    }));
    expect(await clipboard.copy()).toBe(false);
    expect(useSlidesManualSubmissionStore().notice).toContain('changed while copying');
    expect(useSlidesManualSubmissionStore().notice).not.toContain('文稿已变化');

    vi.mocked(slidesApi.copyObjects).mockRejectedValueOnce(new Error('unexpected backend error'));
    expect(await clipboard.copy()).toBe(false);
    expect(useSlidesManualSubmissionStore().notice).toBe('Copy failed. Please copy again.');
    expect(useSlidesElementClipboardStore().content).toBeNull();
    // 原文没有丢：进了诊断日志。
    expect(warn).toHaveBeenCalledWith('slides.element_clipboard.warning', expect.objectContaining({ detail: 'Error: unexpected backend error' }));
    warn.mockRestore();
  });
});
