// @vitest-environment jsdom
import { computed, effectScope, ref, shallowRef } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotificationStore } from '@/app/notification';
import type {
  DocumentCommentActionResult,
  DocumentCommentsController,
} from '../definitions/documentCommentsController';
import { registerDocumentComments, useDocumentComments } from '../registry/openDocumentComments';
import { useCommentThreadActions } from './useCommentThreadActions';

const DONE: DocumentCommentActionResult = { ok: true };

function makeController(
  documentId: string,
  overrides: Partial<DocumentCommentsController> = {},
): DocumentCommentsController {
  return {
    documentId,
    loadState: computed(() => 'ready'),
    threads: computed(() => []),
    activeThreadId: ref(null),
    create: vi.fn(async () => DONE),
    reply: vi.fn(async () => DONE),
    edit: vi.fn(async () => DONE),
    remove: vi.fn(async () => DONE),
    restore: vi.fn(async () => DONE),
    setResolved: vi.fn(async () => DONE),
    whenSaved: async () => true,
    reveal: vi.fn(async () => true),
    ...overrides,
  };
}

/** 打开一份文档并挂上界面；`closeView` 只收起界面，`closeDocument` 连文档一起关掉。 */
function openDocument(controller: DocumentCommentsController) {
  const unregister = registerDocumentComments(controller);
  const scope = effectScope();
  const actions = scope.run(() => useCommentThreadActions(controller));
  if (!actions) throw new Error('actions were not created');
  return {
    actions,
    closeView: () => scope.stop(),
    closeDocument: () => {
      unregister();
      scope.stop();
    },
  };
}

describe('评论操作', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('删除后可以撤回；只收起列表时仍能撤回，文档关掉后不再给撤回', async () => {
    const notifications = useNotificationStore();
    const controller = makeController('doc-delete');
    const first = openDocument(controller);
    await first.actions.threadEvents.delete({ threadId: 't1', commentId: 'c1' });
    first.closeView();
    expect(notifications.visible).toHaveLength(1);
    notifications.visible[0]?.action?.onClick();
    expect(controller.restore).toHaveBeenCalledWith('c1');

    const second = openDocument(makeController('doc-closed'));
    await second.actions.threadEvents.delete({ threadId: 't2', commentId: 'c2' });
    expect(notifications.visible).toHaveLength(2);
    second.closeDocument();
    expect(notifications.visible).toHaveLength(1);
  });

  it('回复失败把原因交回输入框，标为已解决失败才弹提示', async () => {
    const notifications = useNotificationStore();
    const failure: DocumentCommentActionResult = { ok: false, code: 'comment_not_found' };
    const { actions } = openDocument(makeController('doc-failure', {
      reply: async () => failure,
      setResolved: async () => failure,
    }));
    const done = vi.fn();
    await actions.threadEvents.reply({ threadId: 't1', body: '再核对一下', done });
    expect(done).toHaveBeenCalledWith(failure);
    expect(notifications.visible).toHaveLength(0);

    await actions.threadEvents['set-resolved']({ threadId: 't1', resolved: true });
    expect(notifications.visible.map(item => item.type)).toEqual(['error']);
    await actions.resolveAgentReplied(['t1', 't2']);
    expect(actions.resolvingAgentReplied.value).toBe(false);
  });

  it('正在看的那条解决或重新打开后不再算正在看；解决别的、没改成时保持原样', async () => {
    const setResolved = vi.fn(async (): Promise<DocumentCommentActionResult> => DONE);
    const controller = makeController('doc-resolve', { setResolved });
    const { activeThreadId } = controller;
    const { actions } = openDocument(controller);

    activeThreadId.value = 't1';
    await actions.threadEvents['set-resolved']({ threadId: 't2', resolved: true });
    expect(activeThreadId.value).toBe('t1');
    setResolved.mockResolvedValueOnce({ ok: false, code: 'comment_not_found' });
    await actions.threadEvents['set-resolved']({ threadId: 't1', resolved: true });
    expect(activeThreadId.value).toBe('t1');

    await actions.threadEvents['set-resolved']({ threadId: 't1', resolved: true });
    expect(activeThreadId.value).toBeNull();
    activeThreadId.value = 't1';
    await actions.threadEvents['set-resolved']({ threadId: 't1', resolved: false });
    expect(activeThreadId.value).toBeNull();
    activeThreadId.value = 't2';
    await actions.resolveAgentReplied(['t1', 't2']);
    expect(activeThreadId.value).toBeNull();
  });

  it('同一份文档重新打开时，旧的注销晚到也不影响新的', () => {
    const current = useDocumentComments('doc-reopen');
    const closeOld = registerDocumentComments(makeController('doc-reopen'));
    const reopened = makeController('doc-reopen');
    const closeNew = registerDocumentComments(reopened);
    closeOld();
    expect(current.value).toBe(reopened);
    closeNew();
    expect(current.value).toBeNull();
  });

  it('列表开着时同一文档登记了新的接口，之后的回复落在新接口上；删除后的撤回仍用删除时的接口', async () => {
    const notifications = useNotificationStore();
    const first = makeController('doc-replace');
    const second = makeController('doc-replace');
    const current = shallowRef<DocumentCommentsController>(first);
    const closeFirst = registerDocumentComments(first);
    const scope = effectScope();
    const actions = scope.run(() => useCommentThreadActions(() => current.value));
    if (!actions) throw new Error('actions were not created');

    await actions.threadEvents.delete({ threadId: 't1', commentId: 'c1' });
    const closeSecond = registerDocumentComments(second);
    current.value = second;
    closeFirst();

    const done = vi.fn();
    await actions.threadEvents.reply({ threadId: 't1', body: '发到新接口', done });
    expect(first.reply).not.toHaveBeenCalled();
    expect(second.reply).toHaveBeenCalledWith('t1', '发到新接口');
    expect(done).toHaveBeenCalledWith(DONE);

    // 撤回按钮仍绑定删除那一刻的旧接口；卸载作用域时旧接口已注销，撤回提示随之收起。
    notifications.visible[0]?.action?.onClick();
    expect(first.restore).toHaveBeenCalledWith('c1');
    expect(second.restore).not.toHaveBeenCalled();

    scope.stop();
    expect(notifications.visible).toHaveLength(0);
    closeSecond();
  });
});
