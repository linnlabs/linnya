import { normalizeWorkspaceNodeName } from '@app/schemas';
import { WorkspaceNodeNameEmptyError } from '../definitions/workspaceErrors';

/**
 * 写入 workspace_nodes.name 之前的最后一步，创建、改名和回收站改名找回都经过这里。
 * 入口各自该用默认名还是提示用户，在调用前决定；到这里还没有可用名称就不写入。
 */
export function requireWorkspaceNodeName(input: string): string {
  const name = normalizeWorkspaceNodeName(input);
  if (!name) throw new WorkspaceNodeNameEmptyError();
  return name;
}
