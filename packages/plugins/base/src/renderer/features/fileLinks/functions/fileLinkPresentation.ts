import { hostFileLocatorName, hostFileLocatorPath, type HostFileLocator } from '@app/schemas';
import type {
  FileLinkAction,
  FileLinkDisplayStatus,
  FileLinkIconKind,
  FileLinkMenuItem,
  FileLinkMetaSegment,
  FileLinkPresentation,
  FileLinkTone,
  FileManagerPlatform,
} from '../definitions/fileLinks';
import { FILE_LINK_WRITE_ACTIONS } from '../definitions/fileLinks';
import type { FileLinkText } from './fileLinkText';

/**
 * 文件列的显示规则：只把 Host 回执翻译成“格子上写什么、能做什么”。
 * 哪些类型能直接打开由 Host 判断（回执里的 openMode），插件不再抄一份类型名单，免得两边对不上。
 */

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'tif', 'tiff', 'bmp']);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function iconFor(name: string, status: FileLinkDisplayStatus): FileLinkIconKind {
  const ext = extensionOf(name);
  // Keynote 这类文档包在磁盘上是文件夹，但用户眼里是一份文档：带扩展名的文件夹按文档画。
  if (status.state === 'ready' && status.kind === 'directory' && !ext) return 'folder';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'doc' || ext === 'docx') return 'docx';
  if (ext === 'txt' || ext === 'md') return 'txt';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  return 'document';
}

function volumeName(path: string): string | null {
  const match = /^\/Volumes\/([^/]+)/u.exec(path);
  return match ? match[1] : null;
}

interface StatusText {
  readonly caption: string | null;
  readonly hint: string | null;
  readonly tone: FileLinkTone;
  readonly opensOnClick: boolean;
}

function describeStatus(
  status: FileLinkDisplayStatus,
  path: string,
  t: FileLinkText,
  platform: FileManagerPlatform
): StatusText {
  const problem = (caption: string, hint: string, tone: FileLinkTone): StatusText => ({
    caption,
    hint,
    tone,
    opensOnClick: false,
  });
  switch (status.state) {
    case 'checking':
      return { caption: null, hint: null, tone: 'normal', opensOnClick: true };
    case 'ready':
      if (status.openMode.state === 'reveal_only') {
        return problem(
          t('base.file.caption.revealOnly'),
          t(status.openMode.reason === 'executable' ? 'base.file.hint.executable' : 'base.file.hint.unsupportedOpenType'),
          'muted'
        );
      }
      return { caption: null, hint: null, tone: 'normal', opensOnClick: true };
    case 'missing':
      return problem(t('base.file.caption.missing'), t('base.file.hint.missing'), 'error');
    case 'volume_disconnected': {
      const volume = volumeName(path);
      return problem(
        t('base.file.caption.volumeDisconnected'),
        volume ? t('base.file.hint.volumeNamed', { volume }) : t('base.file.hint.volume'),
        'muted'
      );
    }
    case 'access_denied':
      return problem(
        t('base.file.caption.accessDenied'),
        t(platform === 'windows' ? 'base.file.hint.accessDeniedWindows' : 'base.file.hint.accessDeniedMac'),
        'warning'
      );
    case 'unreachable':
      switch (status.reason) {
        case 'timeout':
        case 'volume_unknown':
          return problem(t('base.file.caption.unreachable'), t('base.file.hint.unreachable'), 'muted');
        case 'io_error':
          return problem(t('base.file.caption.ioError'), t('base.file.hint.ioError'), 'muted');
        case 'needs_authorization':
          return problem(t('base.file.caption.needsAuthorization'), t('base.file.hint.needsAuthorization'), 'pending');
        case 'target_changed':
          return problem(t('base.file.caption.targetChanged'), t('base.file.hint.targetChanged'), 'warning');
        case 'path_not_allowed':
          return problem(t('base.file.caption.pathNotAllowed'), t('base.file.hint.pathNotAllowed'), 'warning');
        case 'unsupported_target':
          return problem(t('base.file.caption.unsupportedTarget'), t('base.file.hint.unsupportedTarget'), 'muted');
        case 'unsupported_platform':
          return problem(t('base.file.caption.unsupportedPlatform'), t('base.file.hint.unsupportedPlatform'), 'muted');
      }
  }
}

export function presentFileLink(
  locator: HostFileLocator,
  status: FileLinkDisplayStatus,
  t: FileLinkText,
  platform: FileManagerPlatform
): FileLinkPresentation {
  const name = hostFileLocatorName(locator);
  const path = hostFileLocatorPath(locator);
  return { locator, name, path, icon: iconFor(name, status), status, ...describeStatus(status, path, t, platform) };
}

/**
 * 越需要用户处理越靠前：失效、磁盘未连接、没权限、等你确认，然后是其他问题，最后是正常和还没查回来的。
 */
function attentionRank(status: FileLinkDisplayStatus): number {
  if (status.state === 'missing') return 0;
  if (status.state === 'volume_disconnected') return 1;
  if (status.state === 'access_denied') return 2;
  if (status.state === 'unreachable' && status.reason === 'needs_authorization') return 3;
  if (status.state === 'ready' || status.state === 'checking') return 5;
  return 4;
}

/**
 * 格子里只露出一个文件，挑最需要处理的放在外面。只影响露出哪一个，不改存储顺序：
 * 弹出列表、记录详情、复制和导出都按用户放进来的顺序。同一档里保持原顺序（sort 是稳定排序）。
 */
export function orderForCell(items: readonly FileLinkPresentation[]): readonly FileLinkPresentation[] {
  return [...items].sort((a, b) => attentionRank(a.status) - attentionRank(b.status));
}

/**
 * 收起来的文件：“+N”保持中性色，颜色只跟着露在外面的那个文件走。
 * 悬停“+N”时逐个列出收起的文件和各自状态；共享提示只能显示一行，所以用分号连起来。
 */
export function summarizeHidden(ordered: readonly FileLinkPresentation[]): {
  readonly count: number;
  readonly tooltip: string;
} {
  const hidden = ordered.slice(1);
  return {
    count: hidden.length,
    tooltip: hidden.map(item => (item.caption ? `${item.name}（${item.caption}）` : item.name)).join('；'),
  };
}

/**
 * 每个文件的菜单，只列这个状态下能做的事。“复制路径”和“移除链接”总在；“移除”只删链接、不动文件，
 * 放最后一组标红。没有写入入口的地方（卡片、只读列）去掉换文件和移除。
 */
export function menuForFileLink(
  item: FileLinkPresentation,
  t: FileLinkText,
  options: { readonly writable: boolean }
): readonly FileLinkMenuItem[] {
  const entry = (action: FileLinkAction, text: string, extra?: { readonly disabledReason?: string; readonly danger?: boolean }) =>
    ({ action, text, ...extra }) satisfies FileLinkMenuItem;
  const status = item.status;
  const items: FileLinkMenuItem[] = [];
  if (status.state === 'ready' || status.state === 'checking') {
    const isPlainFolder = status.state === 'ready' && status.kind === 'directory' && item.icon === 'folder';
    if (status.state === 'ready' && status.openMode.state === 'reveal_only') {
      items.push(entry('open', t('base.file.action.open'), { disabledReason: item.hint ?? undefined }));
    } else {
      items.push(entry('open', isPlainFolder ? t('base.file.action.openFolder') : t('base.file.action.open')));
    }
    items.push(
      entry('reveal', t('base.file.action.reveal')),
      entry('copyPath', t('base.file.action.copyPath')),
      entry('replace', t('base.file.action.replace'))
    );
  } else if (status.state === 'access_denied') {
    items.push(
      entry('reveal', t('base.file.action.reveal')),
      entry('copyPath', t('base.file.action.copyPath')),
      entry('replace', t('base.file.action.replace'))
    );
  } else if (status.state === 'unreachable' && status.reason === 'needs_authorization') {
    items.push(
      entry('confirm', t('base.file.action.confirm')),
      entry('copyPath', t('base.file.action.copyPath')),
      entry('repick', t('base.file.action.repick'))
    );
  } else if (
    status.state === 'unreachable' &&
    (status.reason === 'timeout' || status.reason === 'io_error' || status.reason === 'volume_unknown')
  ) {
    items.push(
      entry('recheck', t('base.file.action.recheck')),
      entry('copyPath', t('base.file.action.copyPath')),
      entry('repick', t('base.file.action.repick'))
    );
  } else {
    items.push(entry('copyPath', t('base.file.action.copyPath')), entry('repick', t('base.file.action.repick')));
  }
  items.push({ separator: true }, entry('remove', t('base.file.action.remove'), { danger: true }));
  if (options.writable) return items;
  const readable = items.filter(item => item.separator || !FILE_LINK_WRITE_ACTIONS.has(item.action));
  // 去掉写入项后末尾留下的分隔线也一并去掉。
  return readable[readable.length - 1]?.separator ? readable.slice(0, -1) : readable;
}

/**
 * 列表第二行：有状态字时放在开头（不和长文件名挤在一行），后面跟说明；
 * 正常的文件写大小和修改时间，没有大小的文件夹写“文件夹”。
 */
export function metaSegments(
  item: FileLinkPresentation,
  t: FileLinkText,
  format: { readonly size: (bytes: number) => string; readonly time: (ms: number) => string }
): readonly FileLinkMetaSegment[] {
  const segments: FileLinkMetaSegment[] = [];
  if (item.caption) segments.push({ text: item.caption, keep: true, tone: item.tone });
  if (item.hint) {
    segments.push({ text: item.hint, keep: false });
    return segments;
  }
  if (item.status.state !== 'ready') return segments;
  if (item.status.sizeBytes !== null) segments.push({ text: format.size(item.status.sizeBytes), keep: true });
  else if (item.status.kind === 'directory') segments.push({ text: t('base.file.folder'), keep: true });
  segments.push({ text: t('base.file.modifiedAt', { time: format.time(item.status.modifiedAtMs) }), keep: true });
  return segments;
}
