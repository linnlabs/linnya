import { shallowRef } from 'vue';
import { readWorkspaceDocument } from '@plugin/renderer/workspaceRuntime';
import {
  contentSchema,
  documentLayout,
  type BaseLayout,
} from '../../../shared/features/baseDocument/layout';

// Host 在 open 完成后挂载页面，正文在这次打开时读取一次，并随会话关闭释放。
export const openedTable = shallowRef<{ documentId: string; layout: BaseLayout } | null>(null);
export async function readTableLayout(documentId: string) {
  const response = await readWorkspaceDocument({ documentId });
  if (!response.success) throw new Error(response.error);
  return documentLayout(contentSchema.parse(response.data.content));
}
