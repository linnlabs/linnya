// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentOperationFailedError } from '@/domains/editor/features/document-session/definitions/documentOperationFailedError';

const mocks = vi.hoisted(() => {
  const fileStore = {
    currentFilePath: 'doc-1' as string | null,
    currentFileName: null as string | null,
    isDirty: true,
    isLoading: false,
    isSaving: false,
    autoSaveInterval: 0,
    setFilePath() {},
    setDirty(dirty: boolean) {
      fileStore.isDirty = dirty;
    },
    setSaving(saving: boolean) {
      fileStore.isSaving = saving;
    },
  };
  return {
    fileStore,
    show: vi.fn(),
    hide: vi.fn(),
    save: vi.fn(),
    editor: { id: 'editor-1' },
  };
});

vi.mock('@/app/active-document', () => ({ useFileStore: () => mocks.fileStore }));
vi.mock('@/app/notification', async importOriginal => ({
  ...await importOriginal<typeof import('@/app/notification')>(),
  useNotificationStore: () => ({ show: mocks.show, hide: mocks.hide }),
}));
vi.mock('@/shared/stores/ui', () => ({ useUIStore: () => ({ getEditor: () => mocks.editor }) }));
vi.mock('@/shared/ports/markdownDocumentEditorRuntimePort', () => ({
  getMarkdownDocumentEditorRuntimePort: () => ({ getReadyEditor: () => mocks.editor }),
}));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: {} }));
vi.mock('@/domains/workspace/functions/resolveCurrentWorkspaceMessage', () => ({
  resolveCurrentWorkspaceMessage: (key: string) => key,
}));
vi.mock('@/domains/editor/features/document-session', () => ({
  saveMarkdownDocumentSession: mocks.save,
  flushMarkdownSourceDraft: vi.fn(async () => true),
  closeMarkdownDocumentSession: vi.fn(async () => undefined),
  isDocumentOperationNotFoundError: (error: unknown) => (
    error instanceof Error && Reflect.get(error, 'code') === 'DOCUMENT_NOT_FOUND'
  ),
}));

const session = { documentId: 'doc-1', type: 'markdown' };

describe('markdownHandler save failure handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fileStore.isDirty = true;
    mocks.fileStore.isSaving = false;
  });

  it('文档已删除时保存按取消收尾，不提示也不留常驻失败通知', async () => {
    mocks.save.mockRejectedValueOnce(new DocumentOperationFailedError(
      'Document not found: doc-1',
      { key: 'workspace.sidebar.node.notFound' },
      'DOCUMENT_NOT_FOUND',
    ));
    const { markdownHandler } = await import('../handlers/markdown');

    await expect(markdownHandler.save!({ reason: 'auto', session })).resolves.toBe(true);

    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.hide).toHaveBeenCalledWith('document.save:doc-1');
    expect(mocks.fileStore.isDirty).toBe(false);
  });

  it('其他原因的保存失败照旧提示，并使用产品文案而不是英文原文或内部编号', async () => {
    mocks.save.mockRejectedValueOnce(new Error('SQLITE_BUSY: 17e6-internal-id'));
    const { markdownHandler } = await import('../handlers/markdown');

    await expect(markdownHandler.save!({ reason: 'auto', session })).resolves.toBe(false);

    expect(mocks.show).toHaveBeenCalledWith(
      'workspace.fileManager.save.exception',
      'error',
      { recoveryKey: 'document.save:doc-1' },
    );
    expect(mocks.show.mock.calls[0]?.[0]).not.toContain('SQLITE_BUSY');
    expect(mocks.show.mock.calls[0]?.[0]).not.toContain('17e6');
    expect(mocks.hide).not.toHaveBeenCalled();
  });

  it('后端给出可读原因时仍按文案表提示，不显示后端诊断原文', async () => {
    mocks.save.mockRejectedValueOnce(new DocumentOperationFailedError(
      'Document reference: target_not_found',
      { key: 'workspace.fileManager.markdown.referenceNotSavable' },
    ));
    const { markdownHandler } = await import('../handlers/markdown');

    await expect(markdownHandler.save!({ reason: 'auto', session })).resolves.toBe(false);

    expect(mocks.show).toHaveBeenCalledWith(
      'workspace.fileManager.markdown.referenceNotSavable',
      'error',
      { recoveryKey: 'document.save:doc-1' },
    );
  });
});
