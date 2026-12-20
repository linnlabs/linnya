import type { WorkbenchTaskReview } from '@app/schemas/workbench';
import type {
  ProjectWorkItemContribution, ProjectWorkItemPeriod, ProjectWorkItemReview, ProjectWorkItemReviewResult,
} from '@linnya/plugin-host-contract/backend/projectWorkItems';
import { mergeWorkItems } from '../functions/projectWorkItemTotals';

export async function readWorkItems(
  sources: readonly ProjectWorkItemContribution[], projectIds: readonly string[], period: ProjectWorkItemPeriod,
  fail: (error: unknown) => void,
) {
  // 插件可能同步抛错或异步拒绝。分别接纳，某一来源失败时保留其余来源已读到的待办。
  const results = await Promise.allSettled(sources.map(async source => source.read(projectIds, period)));
  const available = results.flatMap(result => {
    if (result.status === 'fulfilled') return [result.value];
    fail(result.reason);
    return [];
  });
  return available.length ? mergeWorkItems(available) : null;
}

export async function reviewWorkbenchTask(
  sources: readonly ProjectWorkItemContribution[], request: WorkbenchTaskReview,
): Promise<ProjectWorkItemReviewResult> {
  const input: ProjectWorkItemReview = {
    projectId: request.project_id, documentId: request.document_node_id, recordId: request.record_id,
    revision: request.revision, requestId: request.request_id,
    ...(request.action === 'return' ? { action: 'return', note: request.note } : { action: 'approve' }),
  };
  // 审核会写入。只有明确不拥有这份文档才可转给下一个插件。
  for (const source of sources) {
    const result = await source.review(input);
    if (result.kind !== 'not_found') return result;
  }
  return { kind: 'not_found' };
}
