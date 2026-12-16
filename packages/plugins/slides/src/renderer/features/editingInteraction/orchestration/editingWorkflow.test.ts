// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { effectScope, nextTick, ref, computed } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  registerMessageCatalogs,
  unregisterMessageCatalogOwner,
  useLocalizationStore,
} from '@/app/localization';
import { documentSaveNotificationKey, hideWorkspaceNotification, markActiveFileDirty } from '@plugin/renderer/workspaceRuntime';
import type { SlidesInsertedObject, SlidesManualEditCommand, SlidesManualEditCommandResult } from '@plugin/slides/shared/authoringEditing';
import { type ManualEditIntent, type ManualEditQueuePorts, useManualEditQueue, useSlidesManualSubmissionStore } from '../../manualEditing/submission';
import { MANUAL_EDITING_MESSAGE_CATALOG, useManualEditingLocalization } from '../../manualEditing/ui';
import type { TextEditingTarget } from '../../textEditing';
import { useSlidesEditingInteractionStore } from '../store/slidesEditingInteractionStore';
import { useSlidesStore } from '../../documentRuntime';
import { useSlidesDocumentSave } from '../../../page/orchestration/useSlidesDocumentSave';
import { slidesFileHandler } from '../../documentRuntime';
import { useTextInputSession } from './useTextInputSession';

vi.mock('@plugin/renderer/workspaceRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('@plugin/renderer/workspaceRuntime')>(),
  hideWorkspaceNotification: vi.fn(),
  getActiveFileSession: () => ({ documentId: 'deck', type: 'slides' }),
  markActiveFileDirty: vi.fn(),
  showWorkspaceNotification: vi.fn(),
  throwIfFileSessionOpenCancelled: vi.fn(),
}));

const target: TextEditingTarget = {
  elementId: 'badge', targetKind: 'shape', authoringRef: { slideKey: 'overview', editKey: 'badge' },
  content: 'Original', origin: { x: 1, y: 1 }, width: 3, height: 1, rotation: 0,
  padding: { top: 0, right: 0, bottom: 0, left: 0 }, verticalOffset: 0,
  fontFamily: 'Arial', fontSizePt: 18, appliedFontScale: 1, fontWeight: 'normal', fontStyle: 'normal',
  color: '#000000', textAlign: 'left', lineHeight: 1.2, opacity: 1,
};
const other = { ...target, elementId: 'other', authoringRef: { ...target.authoringRef, editKey: 'other' } };
const scopes: ReturnType<typeof effectScope>[] = [];

function createWorkflow(message: ManualEditQueuePorts['message'] = key => key) {
  const slides = useSlidesStore();
  const documentId = computed({ get: () => slides.currentDeckId, set: value => slides.beginDocument(value) });
  documentId.value = 'deck';
  const revision = ref(1);
  const presentedRevision = ref<number | null>(null);
  const commands: { command: SlidesManualEditCommand; resolve: (value: SlidesManualEditCommandResult) => void }[] = [];
  const submit = vi.fn((command: SlidesManualEditCommand) => new Promise<SlidesManualEditCommandResult>(resolve => {
    commands.push({ command, resolve });
  }));
  const refresh = vi.fn(async (_id: string, version?: number) => {
    if (version !== undefined) revision.value = version;
  });
  const scope = effectScope();
  scopes.push(scope);
  const workflow = scope.run(() => {
    const queue = useManualEditQueue({
      readPresentedRevision: () => presentedRevision.value,
      createCommandId: () => crypto.randomUUID(), submit, refreshDocument: refresh, message,
      readSnapshot: () => ({ documentId: documentId.value, presentationError: null, renderVersion: revision.value,
        buildState: documentId.value === null ? null : { state: 'ready', presentationId: documentId.value,
          versionId: `v${revision.value}`, versionNumber: revision.value, sourceHash: 'a'.repeat(64) } }),
    });
    useSlidesDocumentSave(queue);
    return { queue, text: useTextInputSession(queue), store: useSlidesManualSubmissionStore(), drafts: useSlidesEditingInteractionStore() };
  });
  if (!workflow) throw new Error('Fixture scope failed');
  function commit(index: number, version: number): void {
    const item = commands[index];
    if (!item) throw new Error(`Missing command ${index}`);
    item.resolve({ status: 'committed', commandId: item.command.commandId,
      documentId: item.command.documentId, revisionId: `v${version}`, revision: version, history: { revisionId: `v${version}`, undoDepth: version - 1, redoDepth: 0 } });
  }
  function reject(index: number, code = 'operation_invalid'): void {
    const item = commands[index];
    if (!item) throw new Error(`Missing command ${index}`);
    item.resolve({ status: 'validation_failed', commandId: item.command.commandId,
      documentId: item.command.documentId, code, message: 'Cannot rewrite source' });
  }
  function failBuild(index: number, code: string): void {
    const item = commands[index];
    if (!item) throw new Error(`Missing command ${index}`);
    item.resolve({ status: 'build_failed', commandId: item.command.commandId, documentId: item.command.documentId,
      code, message: 'The managed image store is unavailable.', retryable: true });
  }
  return { presentedRevision, present: (revision: number) => { presentedRevision.value = revision; }, ...workflow, commands, submit, refresh, documentId, revision, commit, reject, failBuild };
}

async function flush() { await Promise.resolve(); await nextTick(); await Promise.resolve(); await nextTick(); }

const box = { x: 1, y: 1, w: 2, h: 1 };
const textObject: SlidesInsertedObject = { kind: 'text', box, editKey: 'title', content: '文字', style: { fontSize: 28 } };
const shape = { kind: 'shape', box, editKey: 'shape', fill: '#123456', content: '' } as const;
function insert(object: SlidesInsertedObject): ManualEditIntent {
  return { operation: { op: 'insert_objects', index: 0, objects: [object] } };
}
const nonStaticActions: readonly { intent: ManualEditIntent; zh: string; en: string }[] = [
  { intent: insert(textObject), zh: '插入文字', en: 'insert text' },
  { intent: insert({ ...shape, geometry: 'rect' }), zh: '插入矩形', en: 'insert a rectangle' },
  { intent: insert({ ...shape, geometry: 'ellipse' }), zh: '插入圆形', en: 'insert a circle' },
  { intent: insert({ kind: 'image', box, editKey: 'photo', assetId: 'image', fit: 'contain', alt: 'test' }), zh: '插入图片', en: 'insert an image' },
  { intent: { ...insert(textObject), clipboardAction: 'paste' }, zh: '粘贴对象', en: 'paste objects' },
  { intent: { ...insert(textObject), clipboardAction: 'duplicate' }, zh: '复制对象', en: 'duplicate objects' },
  { intent: { operation: { op: 'insert_blank_slide', index: 1 } }, zh: '插入空白页', en: 'insert a blank slide' },
  { intent: { operation: { op: 'duplicate_slide', index: 0 } }, zh: '复制幻灯片', en: 'duplicate this slide' },
  { intent: { operation: { op: 'delete_slide', index: 0 } }, zh: '删除幻灯片', en: 'delete this slide' },
  { intent: { operation: { op: 'move_slide', index: 0, toIndex: 1 } }, zh: '移动幻灯片', en: 'move this slide' },
];

describe('editing interaction + real submission queue', () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => {
    for (const scope of scopes.splice(0)) scope.stop();
    unregisterMessageCatalogOwner(MANUAL_EDITING_MESSAGE_CATALOG.owner);
  });

  it('releases input immediately, retains its preview, and keeps a newer session intact across old receipts', async () => {
    const w = createWorkflow();
    w.text.open(target); w.text.draft.value = 'First\nline';
    expect(w.text.requestCommit()).toBe('submitted');
    expect(w.text.target.value).toBeNull();
    expect(w.drafts.textDrafts[0]?.content).toBe('First\nline');
    w.text.open(target);
    const nextSessionId = w.text.sessionId.value;
    expect(w.text.draft.value).toBe('First\nline');
    w.text.draft.value = 'Second draft';
    w.commit(0, 2); await flush();
    expect(w.drafts.textDrafts).toHaveLength(1);
    w.present(2); await flush();
    expect(w.drafts.textDrafts).toHaveLength(0);
    expect(w.text.sessionId.value).toBe(nextSessionId);
    expect(w.text.draft.value).toBe('Second draft');
    w.text.requestCommit();
    expect(w.commands[1]?.command.expectedBase.revision).toBe(2);
  });

  it('serializes queued edits, preserving each completed action for undo, against the newly displayed revision', async () => {
    const w = createWorkflow();
    w.text.open(target); w.text.draft.value = 'A'; w.text.requestCommit();
    w.text.open(other); w.text.draft.value = 'B'; w.text.requestCommit();
    w.text.open(other); w.text.draft.value = 'B2'; w.text.requestCommit();
    expect(w.store.queue).toHaveLength(2);
    expect(w.store.queue[0]?.clientOperationIds).toHaveLength(1);
    w.commit(0, 2); await flush();
    expect(w.commands).toHaveLength(1);
    w.present(2); await flush();
    expect(w.commands[1]?.command).toMatchObject({ expectedBase: { revision: 2 }, operation: { content: 'B' } });
    w.commit(1, 3); await flush(); w.present(3); await flush();
    expect(w.commands[2]?.command).toMatchObject({ expectedBase: { revision: 3 }, operation: { content: 'B2' } });
    w.commit(2, 4); await flush(); w.present(4); await flush();
    expect(w.drafts.textDrafts).toEqual([]);
  });

  it('preserves active and dependency-blocked drafts without stealing focus, and allows an unchanged failed draft to retry', async () => {
    const w = createWorkflow();
    w.text.open(target); w.text.draft.value = 'A'; w.text.requestCommit();
    w.text.open(other); w.text.draft.value = 'B'; w.text.requestCommit();
    w.text.open(other); const sessionId = w.text.sessionId.value;
    w.reject(0); await flush();
    expect(w.drafts.textDrafts.map(draft => [draft.content, draft.status])).toEqual([['A', 'failed'], ['B', 'failed']]);
    expect(w.text.sessionId.value).toBe(sessionId);
    expect(w.text.draft.value).toBe('B');
    expect(w.commands).toHaveLength(1);
    w.text.cancel(); w.text.open(target); w.text.requestCommit();
    expect(w.commands[1]?.command.operation).toMatchObject({ content: 'A' });
  });

  it('does not confuse a committed write with a failed refresh, and refresh retry never repeats the write', async () => {
    const w = createWorkflow();
    w.refresh.mockRejectedValueOnce(new Error('network unavailable'));
    w.text.open(target); w.text.draft.value = 'Saved'; w.text.requestCommit();
    w.commit(0, 2); await flush();
    expect(w.store.submission.phase).toBe('awaiting_frame');
    expect(w.store.errorMessage).toContain('presentationRefreshFailed');
    expect(w.drafts.textDrafts[0]?.status).toBe('pending');
    await expect(w.queue.flush()).resolves.toBeUndefined();
    w.text.open(other);
    w.text.draft.value = 'Another pending edit';
    w.text.requestCommit();
    expect(w.store.errorMessage).toContain('presentationRefreshFailed');
    w.text.open(other);
    await w.queue.refreshPresentation();
    w.present(2); await flush();
    expect(w.commands).toHaveLength(2);
    expect(w.commands[1]?.command.operation).toMatchObject({ content: 'Another pending edit' });
    expect(w.drafts.textDrafts).toHaveLength(1);
    expect(w.text.target.value?.elementId).toBe('other');
  });

  it('settles a frame-before-response race and synchronous rejection without waiting for a boolean edge', async () => {
    const w = createWorkflow();
    w.text.open(target); w.text.draft.value = 'Saved'; w.text.requestCommit();
    w.present(2); w.commit(0, 2); await flush();
    expect(w.drafts.textDrafts).toEqual([]);
    w.submit.mockImplementationOnce(command => Promise.resolve({ status: 'validation_failed',
      commandId: command.commandId, documentId: command.documentId, code: 'operation_invalid', message: 'Rejected immediately' }));
    w.text.open(target); w.text.draft.value = 'Rejected'; w.text.requestCommit(); await flush();
    expect(w.text.target.value).toBeNull();
    expect(w.drafts.textDrafts[0]?.status).toBe('failed');
    w.text.open(other); expect(w.text.target.value?.elementId).toBe('other');
  });

  it('does not let an old document response settle a later visit to the same document', async () => {
    const w = createWorkflow();
    const first = w.queue.enqueue({ operation: { op: 'set_text_content', target: target.authoringRef, targetKind: 'shape', content: 'Old' } });
    w.documentId.value = 'another'; w.documentId.value = 'deck';
    await expect(first.settled).resolves.toEqual({ status: 'cancelled' });
    const second = w.queue.enqueue({ operation: { op: 'set_text_content', target: target.authoringRef, targetKind: 'shape', content: 'New' } });
    w.commit(0, 2); await flush();
    expect(w.store.submission.phase).toBe('submitting');
    expect(w.refresh).not.toHaveBeenCalled();
    w.commit(1, 2); await flush(); w.present(2); await flush();
    await expect(second.settled).resolves.toMatchObject({ status: 'presented', commandId: w.commands[1]?.command.commandId });
  });

  it('保存屏障等待所有排队修改落盘，但不等待最后一帧', async () => {
    const w = createWorkflow();
    w.text.open(target); w.text.draft.value = 'A'; w.text.requestCommit();
    w.text.open(other); w.text.draft.value = 'B'; w.text.requestCommit();
    let saved = false;
    const saving = w.queue.flush().then(() => { saved = true; });
    w.commit(0, 2); await flush();
    expect(saved).toBe(false);
    w.present(2); await flush();
    expect(w.commands).toHaveLength(2);
    w.commit(1, 3); await saving;
    expect(saved).toBe(true);
    expect(w.presentedRevision.value).toBe(2);
  });

  it('构建持续失败时，把文字改回已保存内容即放弃失败草稿，不再写入，也能离开文稿', async () => {
    const w = createWorkflow();
    const session = { documentId: 'deck', type: slidesFileHandler.type };
    w.text.open(target); w.text.draft.value = '改过的文字'; w.text.requestCommit();
    await nextTick();
    w.failBuild(0, 'slides.asset.store_unavailable');
    await flush();
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session })).resolves.toBe(false);
    expect(w.drafts.textDrafts.map(draft => [draft.content, draft.status])).toEqual([['改过的文字', 'failed']]);

    w.text.open(target);
    expect(w.text.draft.value).toBe('改过的文字');
    w.text.draft.value = target.content;
    expect(w.text.requestCommit()).toBe('closed');

    expect(w.commands).toHaveLength(1);
    expect(w.drafts.textDrafts).toEqual([]);
    await nextTick();
    expect(hideWorkspaceNotification).toHaveBeenCalledWith(documentSaveNotificationKey('deck'));
    // 提示“未保存文字已保留”随草稿一起撤下。
    expect(w.store.errorMessage).toBeNull();
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session })).resolves.toBe(true);
  });

  it('构建持续失败时，从失败横幅放弃未保存的文字即可离开文稿，不写入、画面回到已保存内容', async () => {
    const w = createWorkflow();
    const session = { documentId: 'deck', type: slidesFileHandler.type };
    w.text.open(target); w.text.draft.value = '改过的文字'; w.text.requestCommit();
    await nextTick();
    w.failBuild(0, 'slides.asset.store_unavailable');
    await flush();
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session })).resolves.toBe(false);

    // 用户又去点了重试：结束输入时会原样再写一次，构建仍然失败。
    w.text.open(target); w.text.requestCommit();
    await nextTick();
    w.failBuild(1, 'slides.asset.store_unavailable');
    await flush();
    expect(w.drafts.hasFailedTextDraft).toBe(true);

    w.text.discardFailedDrafts();
    expect(w.commands).toHaveLength(2);
    expect(w.drafts.textDrafts).toEqual([]);
    expect(w.store.errorMessage).toBeNull();
    // 再次打开读到的是已保存的文字，不是被放弃的草稿。
    w.text.open(target);
    expect(w.text.draft.value).toBe(target.content);
    w.text.requestCommit();
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session })).resolves.toBe(true);
    expect(w.commands).toHaveLength(2);
  });

  it('对象被外部删除、失败草稿再也打不开时，放弃未保存的文字后能离开文稿', async () => {
    const w = createWorkflow();
    const session = { documentId: 'deck', type: slidesFileHandler.type };
    w.text.open(target); w.text.draft.value = '删除前输入的文字';
    // 外部更新删掉了正在编辑的对象：输入照常交给后台，由后台明确拒绝。
    w.text.reconcileTarget(null);
    await nextTick();
    w.reject(0, 'operation_invalid');
    await flush();
    expect(w.drafts.textDrafts).toMatchObject([{ content: '删除前输入的文字', status: 'failed' }]);
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session })).resolves.toBe(false);

    w.text.discardFailedDrafts();
    expect(w.drafts.hasFailedTextDraft).toBe(false);
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session })).resolves.toBe(true);
    expect(w.commands).toHaveLength(1);
  });

  it('放弃只丢掉失败的文字：后续动作清掉失败原因后入口仍在，其他对象正在保存的文字照常落盘', async () => {
    const w = createWorkflow();
    w.text.open(target); w.text.draft.value = '失败的文字'; w.text.requestCommit();
    await nextTick();
    w.failBuild(0, 'slides.asset.store_unavailable');
    await flush();

    w.text.open(other); w.text.draft.value = '另一处修改'; w.text.requestCommit();
    await nextTick();
    // 新动作清掉了上一次的失败原因，但失败草稿还在，横幅靠它继续显示放弃入口。
    expect(w.store.errorMessage).toBeNull();
    expect(w.drafts.hasFailedTextDraft).toBe(true);

    // 正在重新编辑失败草稿时放弃：输入直接收起，不能在结束输入时再提交一遍。
    w.text.open(target);
    expect(w.text.draft.value).toBe('失败的文字');
    w.text.discardFailedDrafts();
    expect(w.text.target.value).toBeNull();
    expect(w.drafts.textDrafts).toMatchObject([{ target: { elementId: 'other' }, content: '另一处修改', status: 'pending' }]);

    w.commit(1, 2); await flush(); w.present(2); await flush();
    expect(w.commands.map(item => item.command.operation)).toMatchObject([
      { op: 'set_text_content', content: '失败的文字' },
      { op: 'set_text_content', content: '另一处修改' },
    ]);
    expect(w.drafts.textDrafts).toEqual([]);
  });

  it('保存屏障传播失败，禁止把未提交队列当成已保存', async () => {
    const w = createWorkflow();
    w.text.open(target); w.text.draft.value = 'A'; w.text.requestCommit();
    const saving = expect(w.queue.flush()).rejects.toThrow('slides.manualEditing.error.validationTargetChanged');
    w.reject(0); await saving;
    expect(w.drafts.textDrafts[0]?.status).toBe('failed');
  });

  it.each(nonStaticActions)('非静态页面列表按实际操作提示“$zh”，不留下未保存标记', async ({ intent, zh, en }) => {
    registerMessageCatalogs(MANUAL_EDITING_MESSAGE_CATALOG);
    const w = createWorkflow(useManualEditingLocalization().manualEditingMessage);
    for (const locale of ['zh-CN', 'en-US'] as const) {
      useLocalizationStore().setCurrentLocale(locale);
      const ticket = w.queue.enqueue(intent);
      await nextTick();
      w.reject(w.commands.length - 1, 'slides_not_static');
      const action = locale === 'zh-CN' ? zh : en;
      await expect(ticket.settled).resolves.toMatchObject({ status: 'failed', message: expect.stringContaining(action) });
      expect(w.store.notice).toContain(action);
      expect(w.store.notice).toContain(locale === 'zh-CN' ? '静态' : 'static');
      expect(w.store.errorMessage).toBeNull();
      expect(w.store.pendingInsertions).toHaveLength(0);
      expect(w.store.pendingPageOperation).toBe(false);
      await w.queue.flush();
      expect(markActiveFileDirty).toHaveBeenLastCalledWith(false);
    }
  });

  it('插入文字被拒后，不必关闭提示就可以通过 Host 保存并切换文稿', async () => {
    const w = createWorkflow();
    const ticket = w.queue.enqueue(insert(textObject));
    const session = { documentId: 'deck', type: slidesFileHandler.type };
    const switching = slidesFileHandler.save?.({ reason: 'view-switch', session });
    w.reject(0, 'slides_not_static');
    await ticket.settled;
    await expect(switching).resolves.toBe(true);
    expect(w.store.notice).not.toBeNull();
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session })).resolves.toBe(true);
    await slidesFileHandler.close?.(session);
    w.documentId.value = 'another';
    expect(w.store.notice).toBeNull();
    expect(w.documentId.value).toBe('another');
  });

  it('文稿构建持续失败时，失败的插入显示本地化原因，之后仍能通过 Host 保存并切换文稿', async () => {
    registerMessageCatalogs(MANUAL_EDITING_MESSAGE_CATALOG);
    useLocalizationStore().setCurrentLocale('zh-CN');
    const w = createWorkflow(useManualEditingLocalization().manualEditingMessage);
    const session = { documentId: 'deck', type: slidesFileHandler.type };
    const ticket = w.queue.enqueue(insert(textObject));
    await nextTick();
    // 离开前的保存屏障正好赶上这次失败：这一次如实报告失败，用户能看到原因。
    const switching = slidesFileHandler.save?.({ reason: 'view-switch', session });
    w.failBuild(0, 'slides.asset.store_unavailable');
    await expect(ticket.settled).resolves.toMatchObject({ status: 'failed' });
    await expect(switching).resolves.toBe(false);
    expect(w.store.errorMessage).toContain('无法读取的图片');
    expect(w.store.errorMessage).not.toContain('managed image store');
    // 失败已撤回预览且没有保留文字，再次切稿不能被同一个旧失败一直挡住。
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session })).resolves.toBe(true);
    useLocalizationStore().setCurrentLocale('en-US');
    w.queue.enqueue(insert(textObject));
    await nextTick();
    w.failBuild(1, 'slides.environment.build_executor_busy');
    await flush();
    expect(w.store.errorMessage).toContain('build service');
  });

  it.each([
    ['zh-CN', 'compose_ambiguous', '请先由 AI 规范源码结构'],
    ['en-US', 'compose_ambiguous', 'Ask AI to normalize the source code'],
    ['en-US', 'operation_invalid', 'Select it again'],
  ] as const)('校验失败按 %s 界面语言说明原因（%s），不显示后台原文', async (locale, code, expected) => {
    registerMessageCatalogs(MANUAL_EDITING_MESSAGE_CATALOG);
    useLocalizationStore().setCurrentLocale(locale);
    const w = createWorkflow(useManualEditingLocalization().manualEditingMessage);
    w.queue.enqueue(insert(textObject));
    await nextTick();
    w.reject(0, code);
    await flush();
    expect(w.store.errorMessage).toContain(expected);
    expect(w.store.errorMessage).not.toContain('Cannot rewrite source');
  });

  it('非静态页面拒绝插入时，排在后面的真实文字草稿仍然阻止切稿', async () => {
    const w = createWorkflow();
    w.queue.enqueue(insert(textObject));
    w.text.open(target); w.text.draft.value = '保留输入'; w.text.requestCommit();
    w.reject(0, 'slides_not_static');
    await flush();
    expect(w.commands).toHaveLength(1);
    expect(w.drafts.textDrafts[0]).toMatchObject({ content: '保留输入', status: 'failed' });
    expect(w.store.errorMessage).toContain('dependentEditsBlocked');
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session: { documentId: 'deck', type: slidesFileHandler.type } })).resolves.toBe(false);
  });

  it('未写入的操作提示不进入保存屏障，也不禁用撤销门控；下一次动作清除提示', async () => {
    const w = createWorkflow();
    w.store.setNotice('当前对象不能独立复制');
    await expect(w.queue.flush()).resolves.toBeUndefined();
    await expect(slidesFileHandler.save?.({ reason: 'view-switch', session: { documentId: 'deck', type: slidesFileHandler.type } }))
      .resolves.not.toBe(false);
    expect(w.store.errorMessage).toBeNull();
    w.queue.enqueue({ operation: { op: 'set_text_content', target: target.authoringRef, targetKind: 'shape', content: 'Next' } });
    expect(w.store.notice).toBeNull();
  });

  it('rejects admission explicitly when the document has closed, without leaving a pending ticket', async () => {
    const w = createWorkflow();
    w.documentId.value = null;
    const ticket = w.queue.enqueue({ operation: { op: 'set_text_content', targetKind: 'shape', target: target.authoringRef, content: 'Draft' } });
    await expect(ticket.settled).resolves.toMatchObject({ status: 'failed', message: expect.stringContaining('snapshotUnavailable') });
    expect(w.commands).toHaveLength(0);
    expect(w.store.queue).toEqual([]);
  });

  it('Host 离开前保存会提交尚未 blur 的输入，并等待最后写回后才允许关闭', async () => {
    const w = createWorkflow();
    w.text.open(target); w.text.draft.value = 'Saved before leaving';
    const saving = slidesFileHandler.save?.({ reason: 'view-switch', session: { documentId: 'deck', type: slidesFileHandler.type } });
    expect(w.commands[0]?.command.operation).toMatchObject({ content: 'Saved before leaving' });
    // 等待期间继续输入另一段，也必须进入离开前的保存屏障。
    w.text.open(other); w.text.draft.value = 'Typed while saving';
    w.commit(0, 2); await flush();
    w.present(2); await flush();
    expect(w.commands[1]?.command.operation).toMatchObject({ content: 'Typed while saving' });
    w.commit(1, 3);
    await expect(saving).resolves.toBe(true);
    await slidesFileHandler.close?.({ documentId: 'deck', type: slidesFileHandler.type });
    expect(w.documentId.value).toBeNull();
  });

  it('后台自动保存不结束正在输入的会话，也不让 Host 清掉 dirty', async () => {
    const w = createWorkflow();
    w.text.open(target); w.text.draft.value = 'Still typing';
    await expect(slidesFileHandler.save?.({ reason: 'auto', session: { documentId: 'deck', type: slidesFileHandler.type } })).resolves.toBe(false);
    expect(w.text.target.value?.elementId).toBe('badge');
    expect(w.text.draft.value).toBe('Still typing');
    expect(w.commands).toHaveLength(0);
  });

  it('Host 保存失败或输入法尚未确认时返回 false，保留原文稿和草稿', async () => {
    const w = createWorkflow();
    const context = { reason: 'view-switch' as const, session: { documentId: 'deck', type: slidesFileHandler.type } };
    w.text.open(target); w.text.draft.value = '中文'; w.text.beginComposition();
    await expect(slidesFileHandler.save?.(context)).resolves.toBe(false);
    expect(w.commands).toHaveLength(0);
    w.text.endComposition();
    const saving = slidesFileHandler.save?.(context);
    w.reject(0);
    await expect(saving).resolves.toBe(false);
    expect(w.documentId.value).toBe('deck');
    expect(w.drafts.textDrafts[0]).toMatchObject({ content: '中文', status: 'failed' });
  });

  it('respects IME confirmation, and Escape keeps the typed text while ending input', () => {
    const w = createWorkflow();
    w.text.open(target); w.text.beginComposition(); w.text.draft.value = '中文';
    w.text.handleCommitShortcut(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true }));
    expect(w.commands).toHaveLength(0);
    expect(w.text.requestCommit()).toBe('blocked');
    w.text.endComposition();
    expect(w.commands[0]?.command.operation).toMatchObject({ content: '中文' });
    w.text.open(other); w.text.draft.value = 'Kept on Escape';
    w.text.handleEscape(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }));
    expect(w.text.target.value?.elementId).toBe('other');
    w.text.handleEscape(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(w.text.target.value).toBeNull();
    expect(w.store.queue[0]?.intent.operation).toMatchObject({ content: 'Kept on Escape' });
  });
});
