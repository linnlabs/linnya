import { PromptKeys, WorkspaceReadFileArgsSchema, type ConversationOptions } from '@app/schemas';
import type { AgentInvokeRequest } from '../../../context/agent/contracts';
import { FIXED_MARKDOWN_READ_SCOPE } from '../../../application/run-resumption/definitions/runDescriptor';
import { runCompletesWithoutModel } from '../../../application/run-resumption/functions/runCompletesWithoutModel';
import {
  readWorkspaceNodeIdentityIncludingDeleted,
  type WorkspaceVfsDatabase,
} from 'src/features/workspace/vfs';

export function resolveFixedMarkdownReadScope(input: {
  readonly request: AgentInvokeRequest;
  readonly options: ConversationOptions | undefined;
  readonly db: WorkspaceVfsDatabase;
}): typeof FIXED_MARKDOWN_READ_SCOPE | undefined {
  const call = input.options?.host_tool_call;
  if (
    !runCompletesWithoutModel(input.options) ||
    call?.tool_name !== 'read_file' ||
    input.request.promptKey !== PromptKeys.DEFAULT ||
    input.request.modelId !== undefined ||
    input.request.model_id !== undefined
  ) return undefined;

  const args = WorkspaceReadFileArgsSchema.safeParse(call.args);
  const prefix = 'workspace:';
  if (!args.success || args.data.view !== 'text' || !args.data.inode?.startsWith(prefix))
    return undefined;

  // 按路径重试可能命中新建的同名插件文档。只有持久 inode 对应的内建文档正文走固定 reader。
  const node = readWorkspaceNodeIdentityIncludingDeleted(input.db, args.data.inode.slice(prefix.length));
  return node?.type === 'document' && !node.deleted && node.projectId === input.request.project_metadata?.id
    ? FIXED_MARKDOWN_READ_SCOPE
    : undefined;
}
