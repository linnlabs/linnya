import type { Selection } from '@tiptap/pm/state';
import type { Mappable } from '@tiptap/pm/transform';
import type { StreamingFollowSelection } from '../StreamingMarkdownCommands';

/** 写作开始时记录用户选区，后续每个插入点都用它与当前选区比较。 */
export function captureStreamingFollowSelection(selection: Selection): StreamingFollowSelection {
  return { anchor: selection.anchor, head: selection.head };
}

export function isStreamingFollowSelectionCurrent(
  selection: Selection,
  followSelection: StreamingFollowSelection | null,
): boolean {
  return followSelection !== null
    && selection.anchor === followSelection.anchor
    && selection.head === followSelection.head;
}

/**
 * 映射到插入不会推动的一侧：用户恰好在跟随位置打字时，当前选区会移动到插入内容之后，
 * 跟随位置仍留在原处，下一次比较即可发现选区已经不一致。
 */
export function mapStreamingFollowSelection(
  followSelection: StreamingFollowSelection | null,
  mapping: Mappable,
): StreamingFollowSelection | null {
  if (followSelection === null) return null;
  const anchor = mapping.mapResult(followSelection.anchor, -1);
  const head = mapping.mapResult(followSelection.head, -1);
  if (anchor.deleted || head.deleted) return null;
  return { anchor: anchor.pos, head: head.pos };
}

/** 文档或选区变化后检查跟随位置是否仍与当前选区一致；不一致就清空且不再恢复。 */
export function retainStreamingFollowSelection(params: {
  followSelection: StreamingFollowSelection | null;
  selection: Selection;
  mapping: Mappable;
  docChanged: boolean;
}): StreamingFollowSelection | null {
  const mapped = params.docChanged
    ? mapStreamingFollowSelection(params.followSelection, params.mapping)
    : params.followSelection;
  return isStreamingFollowSelectionCurrent(params.selection, mapped) ? mapped : null;
}
