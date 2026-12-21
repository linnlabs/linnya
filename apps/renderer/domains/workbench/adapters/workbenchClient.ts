import {
  WorkbenchActivitySchema,
  type WorkbenchActivity,
  type WorkbenchActivityQuery,
  WorkbenchActivityTotalsSchema,
  type WorkbenchActivityTotals,
  type WorkbenchActivityTotalsQuery,
  WorkbenchHandledPageSchema,
  type WorkbenchHandledPage,
  WorkbenchProjectStatusInputSchema,
  WorkbenchQuestionAnswerSchema,
  WorkbenchQuestionDetailSchema,
  WorkbenchSummarySchema,
  WorkbenchTaskReviewSchema,
  type WorkbenchProjectStatusInput,
  type WorkbenchQuestionAnswer,
  type WorkbenchQuestionDetail,
  type WorkbenchSummary,
  type WorkbenchTaskReview,
} from '@app/schemas/workbench';
import {
  WorkbenchBatchPendingSchema,
  WorkbenchBatchReplySchema,
  WorkbenchBatchResultSchema,
  type WorkbenchBatch,
  type WorkbenchBatchReply,
  type WorkbenchBatchResult,
} from '@app/schemas/workbench-batch';
import { isRecord } from '@linnya/foundation';
import { apiFetch, getApiBaseUrl } from '@shared/services/aiService/common';

/** App Server 的失效信号：只说“变了”，界面据此重读，不带数据。 */
const WORKBENCH_CHANGED_CHANNEL = 'workbench-changed';

export class WorkbenchHttpError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, path: string, code: string | null = null) {
    super(code ? `HTTP ${status}: workbench${path} (${code})` : `HTTP ${status}: workbench${path}`);
    this.name = 'WorkbenchHttpError';
    this.status = status;
    this.code = code;
  }
}

export function isWorkbenchConflictError(error: unknown): boolean {
  return error instanceof WorkbenchHttpError && error.status === 409;
}

export async function readWorkbenchSummary(): Promise<WorkbenchSummary> {
  const response = await request('/summary');
  return WorkbenchSummarySchema.parse(await response.json());
}

export async function readWorkbenchActivity(
  { from, to }: WorkbenchActivityQuery,
  signal: AbortSignal,
): Promise<WorkbenchActivity> {
  const response = await request(`/activity?from=${from}&to=${to}`, { signal });
  return WorkbenchActivitySchema.parse(await response.json());
}

export async function readWorkbenchActivityTotals(
  { from, to, bucket, project_id: projectId }: WorkbenchActivityTotalsQuery,
  signal: AbortSignal,
): Promise<WorkbenchActivityTotals> {
  const project = projectId === undefined ? '' : `&project_id=${encodeURIComponent(projectId)}`;
  const response = await request(`/activity/totals?from=${from}&to=${to}&bucket=${bucket}${project}`, { signal });
  return WorkbenchActivityTotalsSchema.parse(await response.json());
}

export async function readWorkbenchHandled(before: number | null, signal: AbortSignal): Promise<WorkbenchHandledPage> {
  const response = await request(before === null ? '/handled' : `/handled?before=${before}`, { signal });
  return WorkbenchHandledPageSchema.parse(await response.json());
}

/** 指定一份文档当项目叙述；按文档身份保存，之后改名、移动都不用重选。 */
export async function setProgressDocument(projectId: string, documentId: string): Promise<void> {
  await request(`/projects/${encodeURIComponent(projectId)}/progress-document`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ document_node_id: documentId }),
  });
}

export async function clearProgressDocument(projectId: string): Promise<void> {
  await request(`/projects/${encodeURIComponent(projectId)}/progress-document`, { method: 'DELETE' });
}

export async function setProjectStatus(projectId: string, input: WorkbenchProjectStatusInput): Promise<void> {
  const validated = WorkbenchProjectStatusInputSchema.parse(input);
  await request(`/projects/${encodeURIComponent(projectId)}/status`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(validated),
  });
}

export async function clearProjectStatus(projectId: string): Promise<void> {
  await request(`/projects/${encodeURIComponent(projectId)}/status`, { method: 'DELETE' });
}

export async function readWorkbenchQuestion(
  runId: string,
  signal?: AbortSignal,
): Promise<WorkbenchQuestionDetail> {
  const response = await request(`/questions/${encodeURIComponent(runId)}`, { signal });
  return WorkbenchQuestionDetailSchema.parse(await response.json());
}

export async function answerWorkbenchQuestion(
  runId: string,
  body: WorkbenchQuestionAnswer,
): Promise<void> {
  const validated = WorkbenchQuestionAnswerSchema.parse(body);
  await request(`/questions/${encodeURIComponent(runId)}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(validated),
  });
}

export async function reviewWorkbenchTask(body: WorkbenchTaskReview): Promise<void> {
  const validated = WorkbenchTaskReviewSchema.parse(body);
  await request('/tasks/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(validated),
  });
}

/** 正在等用户确认的清单；没有时为 null。 */
export async function readWorkbenchBatch(): Promise<WorkbenchBatch | null> {
  const response = await request('/batch');
  return WorkbenchBatchPendingSchema.parse(await response.json()).batch;
}

export async function replyWorkbenchBatch(id: string, reply: WorkbenchBatchReply): Promise<WorkbenchBatchResult> {
  const response = await request(`/batch/${encodeURIComponent(id)}/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(WorkbenchBatchReplySchema.parse(reply)),
  });
  return WorkbenchBatchResultSchema.parse(await response.json());
}

/** `stepOnly`：只是某个运行换了一步工具，正在看总览时才值得重读。 */
export function subscribeWorkbenchChanged(listener: (stepOnly: boolean) => void): () => void {
  return window.electronAPI.on(WORKBENCH_CHANGED_CHANNEL, (stepOnly: unknown) => listener(stepOnly === true))
    ?? (() => undefined);
}

async function readErrorCode(response: Response): Promise<string | null> {
  try {
    const payload: unknown = await response.json();
    if (isRecord(payload) && typeof payload.code === 'string' && payload.code.length > 0) {
      return payload.code;
    }
  } catch {
    // 响应体可能为空或非 JSON。
  }
  return null;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await apiFetch(`${await getApiBaseUrl()}/api/v1/workbench${path}`, init);
  if (!response.ok) {
    throw new WorkbenchHttpError(response.status, path, await readErrorCode(response));
  }
  return response;
}
