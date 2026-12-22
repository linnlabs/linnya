import { describe, expect, it, vi } from 'vitest';
import {
  CanvasTextCardSchema,
  createCanvasPlainTextDocument,
  type CanvasCommitResult,
  type CanvasSnapshot,
  type CanvasTextDocument,
} from '@plugin/canvas/shared';
import { createCanvasDocumentSession, type CanvasDocumentPort } from '../../canvasDocument';
import { canvasText, CanvasUserError } from '../../localization';
import {
  createCanvasDocumentConversion,
  type CanvasDocumentConversionPort,
  type CanvasTextCard,
} from '..';

const user = { kind: 'user', conversationId: null, runId: null } as const;
function textCard(content: CanvasTextDocument, patch: { locked?: boolean } = {}): CanvasTextCard {
  return CanvasTextCardSchema.parse({
    id: 'c1',
    type: 'text',
    schemaVersion: 1,
    revision: 3,
    order: 'a',
    color: 'white',
    locked: patch.locked ?? false,
    createdBy: user,
    updatedBy: user,
    createdAt: 1,
    updatedAt: 1,
    x: 400,
    y: 100,
    width: 240,
    height: 120,
    parentId: null,
    data: { contentVersion: 1, content },
  });
}
const conclusion = textCard(
  createCanvasPlainTextDocument('\n访谈结论：选 B 家\n交期稳定，报价低 8%')
);

async function fixture(
  outcome: (
    input: Parameters<CanvasDocumentPort['commit']>[0]
  ) => Promise<CanvasCommitResult> = async input => ({
    documentId: 'doc',
    requestId: input.requestId,
    sequence: 0,
    results: [{ index: 0, status: 'applied', id: conclusion.id, reason: null }],
    refs: {},
  })
) {
  const snapshot: CanvasSnapshot = {
    documentId: 'doc',
    sequence: 0,
    schemaVersion: 1,
    elements: [conclusion],
  };
  const commit = vi.fn(outcome);
  const undo = vi.fn(async (input: Parameters<CanvasDocumentPort['undo']>[0]) => ({
    commit: { documentId: 'doc', requestId: input.requestId, sequence: 0, results: [], refs: {} },
    canUndo: false,
    canRedo: true,
  }));
  const session = createCanvasDocumentSession({
    read: async () => snapshot,
    changes: vi.fn(),
    commit,
    editing: async () => {},
    close: async () => {},
    undo,
    subscribe: () => () => {},
  });
  await session.open('doc');
  // 文件区里已有的文档名：同一文件夹重名时宿主拒绝并给出说明。
  const taken = new Set(['已有的文档']);
  let created = 0;
  const port = {
    readProjectId: () => 'project',
    listFolders: vi.fn(async () => ({
      folders: [
        { id: 'f-interviews', name: '访谈', parentId: 'f-notes' },
        { id: 'f-notes', name: '笔记', parentId: null },
      ],
      documentParentId: 'f-notes',
    })),
    createDocument: vi.fn(
      async (input: Parameters<CanvasDocumentConversionPort['createDocument']>[0]) => {
        if (taken.has(input.name)) throw new CanvasUserError('这个位置已经有同名文件');
        created += 1;
        return `note-${created}`;
      }
    ),
    deleteDocument: vi.fn(async (_documentId: string) => {}),
    toMarkdown: vi.fn(() => '访谈结论：选 B 家\n\n交期稳定，报价低 8%'),
  } satisfies CanvasDocumentConversionPort;
  const conversion = createCanvasDocumentConversion(session, port);
  return { session, conversion, port, commit, undo };
}

describe('文字卡保存为文档', () => {
  it('预填首段与画布所在文件夹；保存后卡原地换成新文档，撤销只撤这一步，文档要用户确认后才删', async () => {
    const f = await fixture();
    await f.conversion.open(conclusion);
    const { state } = f.conversion;
    expect(state.name.value).toBe('访谈结论：选 B 家');
    expect(state.folderId.value).toBe('f-notes');
    expect(state.folders.value.map(folder => folder.label)).toEqual([
      '项目根目录',
      '笔记',
      '笔记 / 访谈',
    ]);

    f.conversion.setFolder('f-interviews');
    await f.conversion.submit();
    expect(f.port.createDocument).toHaveBeenCalledWith({
      projectId: 'project',
      parentId: 'f-interviews',
      name: '访谈结论：选 B 家',
      markdown: '访谈结论：选 B 家\n\n交期稳定，报价低 8%',
    });
    const request = f.commit.mock.calls[0]?.[0];
    expect(request?.operations).toEqual([
      { op: 'convertToDocument', id: 'c1', baseRevision: 3, documentId: 'note-1' },
    ]);
    expect(state.cardId.value).toBeNull();
    expect(state.notice.value).toEqual({
      kind: 'saved',
      name: '访谈结论：选 B 家',
      documentId: 'note-1',
      actionId: request?.requestId,
    });

    // 撤销带上那次转换的请求编号：之后有别的改动时画布拒绝，而不是撤掉别人的改动。
    await f.conversion.undo();
    expect(f.undo.mock.calls[0]?.[0]).toMatchObject({
      direction: 'undo',
      expectedActionId: request?.requestId,
    });
    expect(f.port.deleteDocument).not.toHaveBeenCalled();
    expect(state.notice.value).toMatchObject({ kind: 'restored', documentId: 'note-1' });

    // 删除在界面上没有恢复入口：先要确认，取消就什么都不删。
    f.conversion.askRemoveDocument();
    expect(state.deleteTarget.value).toEqual({ name: '访谈结论：选 B 家', documentId: 'note-1' });
    f.conversion.cancelRemoveDocument();
    await f.conversion.removeDocument();
    expect(f.port.deleteDocument).not.toHaveBeenCalled();

    // 确认框开着时提示到时消失，确认仍删的是当初那篇。
    f.conversion.askRemoveDocument();
    f.conversion.dismiss();
    await f.conversion.removeDocument();
    expect(f.port.deleteDocument).toHaveBeenCalledWith('note-1');
    expect(state.deleteTarget.value).toBeNull();
    expect(state.notice.value).toEqual({ kind: 'deleted', name: '访谈结论：选 B 家' });
    f.conversion.dispose();
    await f.session.close();
  });

  it('重名时不建文档、草稿留在面板；改名后连点保存只建一篇', async () => {
    const f = await fixture();
    await f.conversion.open(conclusion);
    f.conversion.setName('已有的文档');
    await f.conversion.submit();
    const { state } = f.conversion;
    expect(state.error.value).toBe('这个位置已经有同名文件');
    expect(state.cardId.value).toBe('c1');
    expect(state.name.value).toBe('已有的文档');
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.port.deleteDocument).not.toHaveBeenCalled();

    f.conversion.setName(' / ');
    await f.conversion.submit();
    expect(state.error.value).toBe(canvasText('canvas.convert.nameRequired'));

    // 完成提示写的是实际建出的文件名。
    f.conversion.setName('访谈结论 A/B 家');
    await Promise.all([f.conversion.submit(), f.conversion.submit()]);
    expect(f.port.createDocument).toHaveBeenCalledTimes(2);
    expect(f.commit).toHaveBeenCalledOnce();
    expect(state.notice.value).toMatchObject({
      kind: 'saved',
      documentId: 'note-1',
      name: '访谈结论 A-B 家',
    });
    f.conversion.dispose();
    await f.session.close();
  });

  it('画布拒绝转换（面板开着时卡被别处改过）时删掉刚建的文档，草稿留着可再试', async () => {
    const f = await fixture(async input => ({
      documentId: 'doc',
      requestId: input.requestId,
      sequence: 0,
      results: [{ index: 0, status: 'skipped', id: conclusion.id, reason: 'stale_field' }],
      refs: {},
    }));
    await f.conversion.open(conclusion);
    await f.conversion.submit();
    expect(f.port.deleteDocument).toHaveBeenCalledWith('note-1');
    expect(f.conversion.state.error.value).toBe(canvasText('canvas.convert.changed'));
    expect(f.conversion.state.cardId.value).toBe('c1');
    expect(f.conversion.state.saving.value).toBe(false);
    expect(f.conversion.state.notice.value).toBeNull();
    f.conversion.dispose();
    await f.session.close();
  });

  it('画布在等转换结果时关掉：不知道卡换没换，不删文档', async () => {
    let sent: () => void = () => {};
    const waiting = new Promise<void>(resolve => {
      sent = resolve;
    });
    const f = await fixture(
      () =>
        new Promise<CanvasCommitResult>(() => {
          sent();
        })
    );
    await f.conversion.open(conclusion);
    const saving = f.conversion.submit();
    await waiting;
    await f.session.close();
    await expect(saving).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.port.deleteDocument).not.toHaveBeenCalled();
    f.conversion.dispose();
  });

  it('锁定、正文有图片或文档引用的卡不打开面板，并说明原因', async () => {
    const f = await fixture();
    const withNode = (type: 'image' | 'documentReference') =>
      textCard({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type, attrs: { src: 'asset' } }] }],
      });
    await expect(
      f.conversion.open(textCard(conclusion.data.content, { locked: true }))
    ).rejects.toThrow(canvasText('canvas.convert.blocked.locked'));
    await expect(f.conversion.open(withNode('image'))).rejects.toThrow(
      canvasText('canvas.convert.blocked.image')
    );
    await expect(f.conversion.open(withNode('documentReference'))).rejects.toThrow(
      canvasText('canvas.convert.blocked.reference')
    );
    expect(f.conversion.state.cardId.value).toBeNull();
    expect(f.port.listFolders).not.toHaveBeenCalled();
    f.conversion.dispose();
    await f.session.close();
  });
});
