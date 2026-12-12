import {
  LOCAL_FILE_LINK_LIMIT,
  hostFileLocatorName,
  type HostFileLocator,
  type LocalFileAcquireReply,
  type LocalFileFailure,
  type LocalFileOpenReply,
  type LocalFileRevealReply,
  type LocalFileStatus,
} from '@app/schemas';
import type { FileLinkNotice } from '../definitions/fileLinks';
import type { FileLinkText } from './fileLinkText';

/** Host 拒绝整次请求时给用户的一句话。限流、手势缺失这类都归为“没能完成，请再试一次”。 */
export function failureNotice(reason: LocalFileFailure['reason'], t: FileLinkText): FileLinkNotice {
  switch (reason) {
    case 'unavailable':
    case 'permission_denied':
      return { text: t('base.file.notice.unavailable'), isError: true };
    case 'busy':
      return { text: t('base.file.notice.busy'), isError: true };
    case 'limit_exceeded':
      return { text: t('base.file.notice.limit', { limit: LOCAL_FILE_LINK_LIMIT }), isError: true };
    case 'user_interface_required':
    case 'invalid_request':
    case 'failed':
      return { text: t('base.file.notice.failed'), isError: true };
  }
}

export interface AcquiredFileLinks {
  readonly locators: readonly HostFileLocator[];
  readonly notice: FileLinkNotice | null;
}

/**
 * 选择、拖入、粘贴的回执：记下能记的，再用一句话说清哪些没记、为什么。
 * 受管位置（项目文档所在的目录）单独提示用关系列：那是用户最容易犯、也最该纠正的一种。
 * `fromWorkspaceTree` 表示拖的是 Linnya 侧栏里的项目文档，Host 那边只会看到“没有磁盘文件”。
 */
export function readAcquireReply(
  reply: LocalFileAcquireReply,
  t: FileLinkText,
  options: { readonly fromWorkspaceTree?: boolean } = {}
): AcquiredFileLinks {
  if (!reply.ok) return { locators: [], notice: failureNotice(reply.reason, t) };
  const value = reply.value;
  if (value.state !== 'processed') {
    if (value.state === 'canceled') return { locators: [], notice: null };
    return {
      locators: [],
      notice: options.fromWorkspaceTree
        ? { text: t('base.file.notice.projectDocument'), isError: false }
        : { text: t('base.file.notice.noDiskItems'), isError: false },
    };
  }
  const locators = value.accepted;
  if (value.rejected.length === 0) return { locators, notice: null };
  if (value.rejected.some(item => item.reason === 'path_not_allowed')) {
    return { locators, notice: { text: t('base.file.notice.projectDocument'), isError: false } };
  }
  if (locators.length === 0) return { locators, notice: { text: t('base.file.notice.noDiskItems'), isError: false } };
  return {
    locators,
    notice: {
      text: t('base.file.notice.partialAccepted', { accepted: locators.length, rejected: value.rejected.length }),
      isError: false,
    },
  };
}

/** 点“打开”的回执怎么告诉用户。 */
export type OpenOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'notice'; readonly notice: FileLinkNotice }
  /** Host 当场发现文件不在了：更新这一项的状态，格子跟着改。 */
  | { readonly kind: 'status'; readonly status: LocalFileStatus }
  /** 就近说明为什么不能直接打开，并给“在访达中显示”。 */
  | { readonly kind: 'explain'; readonly title: string; readonly body: string };

export function readOpenReply(reply: LocalFileOpenReply, locator: HostFileLocator, t: FileLinkText): OpenOutcome {
  if (!reply.ok) return { kind: 'notice', notice: failureNotice(reply.reason, t) };
  const value = reply.value;
  const name = hostFileLocatorName(locator);
  switch (value.state) {
    case 'dispatched':
      return { kind: 'done' };
    case 'unavailable':
      return { kind: 'status', status: value.status };
    case 'failed':
      return { kind: 'notice', notice: { text: t('base.file.notice.openFailed', { name }), isError: true } };
    case 'reveal_only':
      if (value.reason === 'no_default_app') {
        return {
          kind: 'explain',
          title: t('base.file.open.noDefaultAppTitle', { name }),
          body: t('base.file.open.noDefaultAppBody'),
        };
      }
      return {
        kind: 'explain',
        title: t('base.file.open.revealOnlyTitle', { name }),
        body: t(value.reason === 'executable' ? 'base.file.hint.executable' : 'base.file.hint.unsupportedOpenType'),
      };
  }
}

export function readRevealReply(reply: LocalFileRevealReply, locator: HostFileLocator, t: FileLinkText): OpenOutcome {
  if (!reply.ok) return { kind: 'notice', notice: failureNotice(reply.reason, t) };
  const value = reply.value;
  switch (value.state) {
    case 'dispatched':
      return { kind: 'done' };
    case 'unavailable':
      return { kind: 'status', status: value.status };
    case 'failed':
      return {
        kind: 'notice',
        notice: { text: t('base.file.notice.revealFailed', { name: hostFileLocatorName(locator) }), isError: true },
      };
  }
}
