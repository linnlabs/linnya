import { normalizeWorkspaceNodeName } from '@app/schemas';
import { isRecord } from '@linnya/foundation';
import type {
  WorkspaceDocumentLifecycleProvider,
  WorkspaceDocumentNameConflict,
} from '../definitions/workspaceDocumentLifecycle';

export function normalizeWorkspaceDocumentType(value: unknown): string {
  const type = typeof value === 'string' ? value.trim() : '';
  return type.length > 0 ? type : 'document';
}

export function normalizeWorkspaceDocumentName(params: {
  readonly value: unknown;
  readonly provider: WorkspaceDocumentLifecycleProvider;
}): string {
  const name = typeof params.value === 'string' ? normalizeWorkspaceNodeName(params.value) : '';
  return name || params.provider.defaultDocumentName;
}

/** IPC 入参来自渲染端：只认两个明确取值，缺省沿用侧边栏的自动加序号。 */
export function normalizeWorkspaceDocumentNameConflict(value: unknown): WorkspaceDocumentNameConflict {
  if (value === undefined || value === 'rename') return 'rename';
  if (value === 'reject') return 'reject';
  throw new Error(`Unsupported document name conflict policy: ${String(value)}`);
}

export function normalizeWorkspaceDocumentMarkdown(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error('Initial document markdown must be a string');
  return value;
}

export function normalizeWorkspaceDocumentAnswerConversationId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) throw new Error('Initial document answer conversation must be a conversation id');
  return value;
}

export function normalizeWorkspaceDocumentCitations(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error('Initial document citations must be an object keyed by ref');
  return value;
}
