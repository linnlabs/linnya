import type Database from 'better-sqlite3';
import {
  SemanticLayerError,
  type SemanticDocumentPort,
  type SemanticObjectRef,
} from '../../definitions/semanticLayer';

export function createSemanticObjectAdmission(
  db: Database.Database,
  documents: SemanticDocumentPort
) {
  const lookup = db.prepare<[string], { container_id: string; deleted_at: number | null }>(
    'SELECT container_id, deleted_at FROM semantic_records WHERE id = ?'
  );
  return (projectId: string, ref: SemanticObjectRef, mode: 'read' | 'write' | 'revoke_claim') => {
    if (ref.kind === 'conversation') {
      throw new SemanticLayerError('unsupported_kind', '对话暂不开放语义对象读写', {
        kind: ref.kind,
      });
    }
    const record = ref.kind === 'record' ? lookup.get(ref.id) : undefined;
    if (ref.kind === 'record' && (!record || (mode === 'write' && record.deleted_at !== null))) {
      throw new SemanticLayerError('object_not_found', '记录不可用');
    }
    const document = documents.read(record?.container_id ?? ref.id);
    // 回收不结束领取。宿主收回时必须能更新被回收的容器，否则恢复后会再次指向已删除的对话。
    // 普通记录端口仍在接纳用户操作时检查行和容器是否活动。
    if (record && mode !== 'revoke_claim' && document?.deletedAt !== null)
      throw new SemanticLayerError('object_not_found', '记录容器不可用');
    if (!document || (mode === 'write' && document.deletedAt !== null)) {
      throw new SemanticLayerError('object_not_found', `找不到文档 ${ref.id}`);
    }
    if (document.projectId !== projectId) {
      throw new SemanticLayerError('outside_project', '文档不在当前项目内');
    }
    if (document.nodeType === 'folder') {
      throw new SemanticLayerError('unsupported_kind', '文件夹不支持添加标签');
    }
    return { ...document, containerId: record?.container_id ?? ref.id };
  };
}
