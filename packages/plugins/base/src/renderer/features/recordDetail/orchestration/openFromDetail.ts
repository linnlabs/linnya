import {
  getWorkspaceNavigationPort,
  type WorkspaceNavigationPort,
} from '@plugin/renderer/workspaceNavigation';
import { hideWorkspaceNotification, showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { errorToString } from '@linnya/foundation';
import type { GridTranslateFn } from '../../grid';
import { formatRecordDetailMessage } from '../definitions/recordDetailMessages';

/** 独立页面没有登记宿主导航，也就没有工作区可去，点了不响应；这是唯一不作声的情况。 */
export function hostNavigation(): WorkspaceNavigationPort | null {
  try {
    return getWorkspaceNavigationPort();
  } catch {
    return null;
  }
}

/**
 * 从详情跳到来源记录、占用唯一值的记录或对话。打不开时详情可能已随文档切换卸载，原因交给宿主通知，不写在面板里。
 * `open` 返回是否真的到达；等待期间用户又点了别处时为 false，这次既不算失败，也不算恢复。
 */
export async function openFromDetail(
  translate: GridTranslateFn,
  failure:
    | 'base.detail.openSourceFailed'
    | 'base.detail.openRecordFailed'
    | 'base.detail.openConversationFailed',
  open: () => Promise<boolean> | undefined
): Promise<void> {
  // 再点一次打开了，上次失败的提示随之收起。
  const recoveryKey = `base:detail:${failure}`;
  try {
    if (await open()) hideWorkspaceNotification(recoveryKey);
  } catch (error) {
    showWorkspaceNotification(
      formatRecordDetailMessage(translate, failure, { reason: errorToString(error) }),
      'error',
      { recoveryKey }
    );
  }
}
