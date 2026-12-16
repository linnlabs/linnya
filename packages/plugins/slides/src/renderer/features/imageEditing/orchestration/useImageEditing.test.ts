// @vitest-environment jsdom
import { createApp, defineComponent, h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerMessageCatalogs, useLocalizationStore } from '@/app/localization';
import { makePresentationView } from '../../../../shared/presentationViewSnapshot/testing/viewFixture';
import { installTestPresentation } from '../../documentRuntime/testing/installTestPresentation';
import { useSlidesManualSelectionStore } from '../../manualEditing/selection';
import { provideManualEditSubmission, useSlidesManualSubmissionStore, type ManualEditIntent } from '../../manualEditing/submission';
import { IMAGE_EDITING_MESSAGE_CATALOG } from '../definitions/imageEditingMessages';
import { ImageFileUnreadableError } from '../definitions/imageFileUnreadableError';
import { SlidesIpcError } from '@plugin/slides/shared/ipc';
import { SLIDES_BACKEND_FAILURE_MESSAGES } from '../../../shared/backendFailureMessages';
import { importSlideImage } from './importSlideImage';
import { useImageEditing } from './useImageEditing';

vi.mock('./importSlideImage', () => ({ importSlideImage: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

function mountImageEditing() {
  setActivePinia(createPinia());
  registerMessageCatalogs(IMAGE_EDITING_MESSAGE_CATALOG);
  registerMessageCatalogs(SLIDES_BACKEND_FAILURE_MESSAGES);
  useLocalizationStore().setCurrentLocale('en-US');
  installTestPresentation({ documentId: 'deck', ...makePresentationView('deck', 1) });
  useSlidesManualSelectionStore().selectTargets([{ elementId: 'figure', nodeKind: 'image', targetKind: 'image', capabilities: [],
    authoringRef: { slideKey: 'overview', editKey: 'figure' }, authoringAncestorRefs: [], bounds: { x: 1, y: 1, w: 2, h: 1 }, polygon: [], translationElementIds: ['figure'] }]);
  const intents: ManualEditIntent[] = [];
  let editing: ReturnType<typeof useImageEditing> | undefined;
  const Child = defineComponent({ setup() { editing = useImageEditing(); return () => null; } });
  createApp(defineComponent({ setup() {
    provideManualEditSubmission({
      enqueue: intent => { intents.push(intent); return { clientOperationId: 'op', settled: Promise.resolve({ status: 'presented', commandId: 'command-1', revision: 1 }) }; },
      flush: async () => {}, refreshPresentation: async () => {},
    });
    return () => h(Child);
  } })).mount(document.createElement('div'));
  if (!editing) throw new Error('Image editing was not mounted');
  return { editing, intents, manual: useSlidesManualSubmissionStore() };
}

const png = () => new File(['png'], 'figure.png', { type: 'image/png' });

describe('replacing an image', () => {
  it('asks for another image when the browser cannot read the chosen file', async () => {
    const { editing, intents, manual } = mountImageEditing();
    vi.mocked(importSlideImage).mockRejectedValueOnce(new ImageFileUnreadableError('NotReadableError'));
    await editing.replaceFile(png());
    expect(manual.notice).toBe('This image cannot be read. Choose another one.');
    expect(intents).toEqual([]);
  });

  it('prefers the backend userMessage key over the generic fallback and keeps the original text in the diagnostic log', async () => {
    const { editing, intents, manual } = mountImageEditing();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(importSlideImage).mockRejectedValueOnce(new SlidesIpcError('Plugin document image asset failed: invalid_media', {
      failureKind: 'application',
      userMessage: {
        key: 'slides.backendError.imageInvalidFormat',
        diagnostic: 'Plugin document image asset failed: invalid_media',
      },
    }));
    await editing.replaceFile(png());
    expect(manual.notice).toContain('image format');
    expect(manual.notice).not.toContain('retry');
    expect(warn).toHaveBeenCalledWith(
      'slides.image_editing.warning',
      expect.objectContaining({
        detail: 'SlidesIpcError (application): Plugin document image asset failed: invalid_media',
      }),
    );
    expect(intents).toEqual([]);
  });

  it('gives a short explanation in the interface language when a backend failure has no recognized key', async () => {
    const { editing, intents, manual } = mountImageEditing();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(importSlideImage).mockRejectedValueOnce(new SlidesIpcError('unknown crash', {
      failureKind: 'application',
      userMessage: { key: 'slides.backendError.unknownFutureKey' },
    }));
    await editing.replaceFile(png());
    expect(manual.notice).toBe('Image import failed. Please retry.');
    expect(warn).toHaveBeenCalledWith(
      'slides.image_editing.warning',
      expect.objectContaining({ detail: 'SlidesIpcError (application): unknown crash' }),
    );
    expect(intents).toEqual([]);
  });

  it('replaces the image once the file is imported', async () => {
    const { editing, intents, manual } = mountImageEditing();
    vi.mocked(importSlideImage).mockResolvedValueOnce({ assetId: 'owned', width: 10, height: 10, previewSource: 'data:' });
    await editing.replaceFile(png());
    expect(manual.notice).toBeNull();
    expect(intents.map(intent => intent.operation)).toEqual([{ op: 'set_image', targetKind: 'image', target: { slideKey: 'overview', editKey: 'figure' }, assetId: 'owned' }]);
  });
});
