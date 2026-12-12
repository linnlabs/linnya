import { readCurrentLayout } from '../rowWindowTransport';
import { shallowRef } from 'vue';
import { readWorkspaceDocument } from '@plugin/renderer/workspaceRuntime';
import {
  contentSchema,
  documentLayout,
  type BaseLayout,
} from '../../../shared/features/baseDocument/layout';

// Host 在 open 完成后挂载页面，正文在这次打开时读取一次，并随会话关闭释放。
export const openedTable = shallowRef<{
  documentId: string;
  layout: BaseLayout & {
    taskTable?: boolean;
    taskTarget?: { projectId: string; statusId: string };
  };
  rowId?: string;
} | null>(null);
export async function readTableLayout(documentId: string) {
  const response = await readWorkspaceDocument({ documentId });
  if (!response.success) throw new Error(response.error);
  const content = contentSchema.parse(response.data.content);
  // 文档 Hook 提供可独立读取的投影。打开已配置的表时，通过正式通道读取共享字段的最新定义。
  return content.formatVersion === 1 ? documentLayout(content) : readCurrentLayout(documentId);
}
