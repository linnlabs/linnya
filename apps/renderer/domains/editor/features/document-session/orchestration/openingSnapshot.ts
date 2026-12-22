import { workspaceGateway } from '../../../../../shared/ipc/workspaceGateway';
import { MarkdownRevisionSnapshotSchema, type MarkdownRevisionSnapshot } from '@app/schemas';
import { DocumentOperationFailedError } from '../definitions/documentOperationFailedError';

async function readDatabaseSnapshot(documentId: string): Promise<MarkdownRevisionSnapshot> {
  const response = await workspaceGateway['read-document']({ documentId, acceptJsonBytes: true });
  // 保留后端给出的用户消息，打开入口据此说明是读取错误还是格式错误。
  if (!response.success) throw new DocumentOperationFailedError(response.error, response.userMessage, response.code);
  return MarkdownRevisionSnapshotSchema.parse(response.data);
}

// 同一窗口同一时刻只有一个目标外壳。不能按文件名跨 A→B→A 复用上一次打开的结果。
let opening: {
  readonly signal: AbortSignal;
  readonly documentId: string;
  readonly result: Promise<PromiseSettledResult<MarkdownRevisionSnapshot>>;
} | undefined;

export function startMarkdownOpeningRead(documentId: string, signal: AbortSignal): () => void {
  // 外壳尚未挂载时也可能读取失败。由正式打开流程接收错误，取消的导航不再提示。
  const result = Promise.allSettled([readDatabaseSnapshot(documentId)]).then(([snapshot]) => snapshot);
  const request = { signal, documentId, result };
  opening = request;
  return () => {
    if (opening === request) opening = undefined;
  };
}

export function invalidateMarkdownOpeningRead(documentId: string): void {
  if (opening?.documentId === documentId) opening = undefined;
}

export async function readSnapshot(documentId: string, signal?: AbortSignal): Promise<MarkdownRevisionSnapshot> {
  if (!opening || opening.signal !== signal || opening.documentId !== documentId) {
    return readDatabaseSnapshot(documentId);
  }
  const request = opening;
  // 等待数据库期间仍可能收到目标文档的更新。结果返回后才结束这次读取的失效窗口。
  const result = await request.result;
  if (opening !== request && !request.signal.aborted) return readDatabaseSnapshot(documentId);
  if (opening === request) opening = undefined;
  if (result.status === 'rejected') throw result.reason;
  return result.value;
}
