import { WorkbenchSummarySchema, type WorkbenchSummary } from '@app/schemas/workbench';
import { apiFetch, getApiBaseUrl } from '@shared/services/aiService/common';

/** App Server 的失效信号：只说“变了”，界面据此重读，不带数据。 */
const WORKBENCH_CHANGED_CHANNEL = 'workbench-changed';

export async function readWorkbenchSummary(): Promise<WorkbenchSummary> {
  const response = await request('/summary');
  return WorkbenchSummarySchema.parse(await response.json());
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

/** `stepOnly`：只是某个运行换了一步工具，正在看工作台时才值得重读。 */
export function subscribeWorkbenchChanged(listener: (stepOnly: boolean) => void): () => void {
  return window.electronAPI.on(WORKBENCH_CHANGED_CHANNEL, (stepOnly: unknown) => listener(stepOnly === true))
    ?? (() => undefined);
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await apiFetch(`${await getApiBaseUrl()}/api/v1/workbench${path}`, init);
  if (!response.ok) throw new Error(`HTTP ${response.status}: workbench${path}`);
  return response;
}
