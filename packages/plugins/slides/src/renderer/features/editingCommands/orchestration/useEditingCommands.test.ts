import { makePresentationView } from '../../../../shared/presentationViewSnapshot/testing/viewFixture';
import { useSlidesManualSelectionStore } from '../../manualEditing/selection';
// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { describe, expect, it, vi } from 'vitest';
import { installTestPresentation } from '../../documentRuntime/testing/installTestPresentation';
import { useSlidesStore } from '../../documentRuntime';
import { provideManualEditSubmission, useSlidesManualSubmissionStore, type ManualEditSettlement, type ManualEditSubmissionPort } from '../../manualEditing/submission';
import { createEditingCommands } from './useEditingCommands';
import { provideEditingCommands, useEditingCommands } from '../ports/editingCommands';
import { useSlidesEditingInteractionStore } from '../../editingInteraction';

function mountCommands(port: ManualEditSubmissionPort) {
  let commands: ReturnType<typeof useEditingCommands> | undefined;
  const Child = defineComponent({ setup() { commands = useEditingCommands(); return () => null; } });
  const app = createApp(defineComponent({ setup() { provideManualEditSubmission(port); provideEditingCommands(createEditingCommands(port)); return () => h(Child); } }));
  app.mount(document.createElement('div'));
  if (!commands) throw new Error('Commands were not mounted');
  return { commands, unmount: () => app.unmount() };
}

describe('useEditingCommands history', () => {
  it('撤销呈现后跳到受影响的页，并请求重新选中受影响对象', async () => {
    setActivePinia(createPinia());
    const view = makePresentationView('deck', 2);
    if (!view.renderModel) throw new Error('Missing model fixture');
    const first = view.renderModel.slides[0];
    if (!first) throw new Error('Missing page fixture');
    installTestPresentation({ documentId: 'deck', ...view, renderModel: { ...view.renderModel, slides: Array.from({ length: 8 }, (_, index) => ({ ...first, slideId: `s${index}`, index })) } });
    const slides = useSlidesStore();
    const manual = useSlidesManualSubmissionStore();
  const manualSelection = useSlidesManualSelectionStore();
      manual.setHistory({ revisionId: 'v2', undoDepth: 1, redoDepth: 0 });
    slides.setCurrentSlide(6);
    let settle: (value: ManualEditSettlement) => void = () => {};
    const port: ManualEditSubmissionPort = {
      enqueue: vi.fn(() => ({ clientOperationId: 'undo', settled: new Promise<ManualEditSettlement>(resolve => { settle = resolve; }) })),
      flush: vi.fn(async () => {}),
      refreshPresentation: vi.fn(async () => {}),
    };
    const { commands, unmount } = mountCommands(port);
    const running = commands.runHistory('undo');
    await nextTick(); await Promise.resolve();
    expect(port.enqueue).toHaveBeenCalledWith({ operation: { op: 'undo' } });
    const targets = [{ slideKey: 'overview', editKey: 'headline' }];
    settle({ status: 'presented', commandId: 'undo', revision: 3, focus: { slideIndex: 2, targets } });
    await running;
    expect(slides.currentSlideIndex).toBe(2);
    expect(manualSelection.revealRequest).toEqual({ targets });
    unmount();
  });
});

describe('useEditingCommands 保存状态', () => {
  it('非文字修改失败撤回后不再报未保存，撤销仍可用；保留着的失败文字才算未保存', () => {
    setActivePinia(createPinia());
    const manual = useSlidesManualSubmissionStore();
    manual.setHistory({ revisionId: 'v2', undoDepth: 1, redoDepth: 0 });
    manual.setError('文稿里有图片无法读取，这次修改没有保存。');
    const { commands, unmount } = mountCommands({
      enqueue: vi.fn(() => ({ clientOperationId: 'unused', settled: new Promise<ManualEditSettlement>(() => {}) })),
      flush: vi.fn(async () => {}),
      refreshPresentation: vi.fn(async () => {}),
    });
    expect(commands.saveStatus.value).toBe('slides.editingCommands.saved');
    expect(commands.canUndo.value).toBe(true);

    useSlidesEditingInteractionStore().setTextDrafts([{
      sessionId: 'session', clientOperationId: 'text', content: '保留输入', status: 'failed',
      target: {
        elementId: 'badge', targetKind: 'shape', authoringRef: { slideKey: 'overview', editKey: 'badge' },
        content: 'Original', origin: { x: 1, y: 1 }, width: 3, height: 1, rotation: 0,
        padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalOffset: 0,
        fontFamily: 'Arial', fontSizePt: 18, appliedFontScale: 1, fontWeight: 'normal', fontStyle: 'normal',
        color: '#000000', textAlign: 'left', lineHeight: 1.2, opacity: 1,
      },
    }]);
    expect(commands.saveStatus.value).toBe('slides.editingCommands.failed');
    expect(commands.canUndo.value).toBe(false);
    unmount();
  });
});
