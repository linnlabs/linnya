import type { MarkdownRevisionCommit } from '@app/schemas';
import type { PendingRevision } from '../definitions/pendingRevision';

type RevisionExpectation = Pick<MarkdownRevisionCommit, 'expectedVersionNumber' | 'expectedPending'>;

/** CAS 规则同时覆盖正文与提议。相同 ID 的提议更新也算变了：旧决策不能用在新提议上。 */
export function isMarkdownRevisionExpectationCurrent(
  request: RevisionExpectation,
  versionNumber: number,
  pendings: readonly Pick<PendingRevision, 'id' | 'revision'>[],
): boolean {
  const expected = new Map(request.expectedPending.map(item => [item.id, item.revision]));
  return versionNumber === request.expectedVersionNumber && expected.size === request.expectedPending.length &&
    expected.size === pendings.length && pendings.every(item => expected.get(item.id) === item.revision);
}

export function assertMarkdownRevisionExpectation(
  request: RevisionExpectation,
  versionNumber: number,
  pendings: readonly PendingRevision[],
): void {
  if (!isMarkdownRevisionExpectationCurrent(request, versionNumber, pendings)) {
    throw new Error('文档或待处理修订已更新，请刷新后重试；本地编辑尚未提交。');
  }
}
