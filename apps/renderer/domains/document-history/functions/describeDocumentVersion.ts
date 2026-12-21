import type { DocumentHistoryEntry, DocumentVersionAuthor } from '@app/schemas';
import type { HistoryMessageKey } from '../locales/historyMessages';

/** 历史列表里一版的说明：主行说改了什么，次行说时间和执行者。 */
export interface DocumentVersionDescription {
  /** 改了什么；早于这项记录的版本依次退到执行者、时间。 */
  readonly title: string;
  /** “时间 · 执行者”，不重复主行已经说过的；没有可补充的为 null。 */
  readonly detail: string | null;
  /** “来自对话《…》”，只有 Agent 运行、对话仍在本项目时有。 */
  readonly conversation: string | null;
}

export interface DescribeDocumentVersionInput {
  readonly entry: DocumentHistoryEntry;
  /** 用户以外执行者的显示名（Agent、子任务、命令行调用方、插件），与项目概览同一套名字，由宿主给出。 */
  readonly nameAuthor: (author: DocumentVersionAuthor) => string;
  readonly message: (key: HistoryMessageKey, params?: Readonly<Record<string, string | number>>) => string;
  /** 版本时间与恢复来源时间共用一种写法，用户才能按“恢复自”的时间在列表里找到那一版。 */
  readonly formatTime: (timestamp: number) => string;
}

/** 分散的页码超过这么多段时只说页数，免得一行列出一长串。 */
const MAX_PAGE_GROUPS = 4;

/**
 * 说明一版是谁改的、改了什么。用户的改动说成“你”，改页面时加“手动”，与 Agent 的改写区分开；
 * 恢复版本说恢复自哪一版，不再列页面差异（那是恢复造成的，不是用户逐页改的）。
 * 改动概要相对提交当时的上一版，历史清理后可能与列表里相邻那一版对不上，见 Core 文档历史 README。
 */
export function describeDocumentVersion(input: DescribeDocumentVersionInput): DocumentVersionDescription {
  const { entry, message } = input;
  const author = entry.author;
  const who = author === undefined
    ? null
    : author.actor === 'user' ? message('history.actor.you') : input.nameAuthor(author);
  const what = describeChange(entry, author?.actor === 'user', input);
  const time = input.formatTime(entry.createdAt);
  // 英文的各段改动说明是小写，合成一行后首字母大写（中文不受影响）。
  const title = what === null ? who ?? time : what.charAt(0).toUpperCase() + what.slice(1);
  const detail = [time, who].filter(part => part !== null && part !== title).join(' · ');
  const conversation = author?.conversationTitle
    ? message('history.fromConversation', { title: author.conversationTitle })
    : null;
  return { title, detail: detail || null, conversation };
}

function describeChange(
  entry: DocumentHistoryEntry,
  byUser: boolean,
  input: DescribeDocumentVersionInput,
): string | null {
  const { message } = input;
  if (entry.restoredFrom) {
    return message('history.change.restoredFrom', { time: input.formatTime(entry.restoredFrom.createdAt) });
  }
  const change = entry.change;
  if (change === undefined) return null;
  switch (change.kind) {
    case 'created':
      return message('history.change.created', { count: change.pageCount });
    case 'document':
      return message(byUser ? 'history.change.manualDocument' : 'history.change.document');
    case 'pages': {
      const parts: string[] = [];
      if (change.changed.length > 0) {
        const pages = formatPageNumbers(change.changed, message('history.pageSeparator'));
        parts.push(pages === null
          ? message(byUser ? 'history.change.manualChangedCount' : 'history.change.changedCount', { count: change.changed.length })
          : message(byUser ? 'history.change.manualChanged' : 'history.change.changed', { pages }));
      }
      if (change.added.length > 0) {
        const pages = formatPageNumbers(change.added, message('history.pageSeparator'));
        parts.push(pages === null
          ? message('history.change.addedCount', { count: change.added.length })
          : message('history.change.added', { pages }));
      }
      if (change.moved?.length) {
        const pages = formatPageNumbers(change.moved, message('history.pageSeparator'));
        parts.push(pages === null
          ? message('history.change.movedCount', { count: change.moved.length })
          : message('history.change.moved', { pages }));
      }
      if (change.removedCount > 0) parts.push(message('history.change.removed', { count: change.removedCount }));
      return parts.join(message('history.change.separator'));
    }
  }
}

/** 升序页码合成区间：2、5 / 1–4；段数太多时返回 null，由调用方只说页数。 */
function formatPageNumbers(pages: readonly number[], separator: string): string | null {
  const groups: string[] = [];
  let start = pages[0];
  let previous = start;
  for (const page of [...pages.slice(1), Number.NaN]) {
    if (page === previous + 1) {
      previous = page;
      continue;
    }
    groups.push(start === previous ? String(start) : `${start}–${previous}`);
    start = page;
    previous = page;
  }
  return groups.length > MAX_PAGE_GROUPS ? null : groups.join(separator);
}
