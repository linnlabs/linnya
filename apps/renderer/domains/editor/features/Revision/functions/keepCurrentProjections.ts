import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { MarkdownPendingRevisionDTO } from '@app/schemas';
import type { CanonicalPendingSession, RevisionProjectionEntry } from '../definitions/revision';

interface KeepCurrentProjectionsInput {
  /** 新快照合并本地草稿后的正文，不含修订显示。 */
  readonly document: ProseMirrorNode;
  readonly pending: readonly MarkdownPendingRevisionDTO[];
  /** 屏幕上的文档及其还原出的正文。 */
  readonly current: ProseMirrorNode;
  readonly currentBaseline: ProseMirrorNode;
  readonly sessions: Readonly<Record<string, CanonicalPendingSession>>;
  readonly projections: ReadonlyMap<string, RevisionProjectionEntry>;
}

function rootsById(document: ProseMirrorNode): Map<unknown, ProseMirrorNode> {
  const roots = new Map<unknown, ProseMirrorNode>();
  document.forEach(root => { roots.set(root.attrs.id, root); });
  return roots;
}

/**
 * 建议没变、所在块的正文也没变时，留着屏幕上的显示，不拆掉重画：光标、块内已打的字和表格的行列样式都不动。
 * 返回要显示的文档，以及留下显示的块。
 */
export function keepCurrentProjections(input: KeepCurrentProjectionsInput): {
  readonly document: ProseMirrorNode;
  readonly keptBlockIds: ReadonlySet<string>;
} {
  const pending = new Map(input.pending.map(dto => [dto.blockId, dto]));
  const shown = rootsById(input.current);
  const baselines = rootsById(input.currentBaseline);
  const keptBlockIds = new Set<string>();
  const roots: ProseMirrorNode[] = [];
  input.document.forEach(root => {
    const id: unknown = root.attrs.id;
    const dto = typeof id === 'string' ? pending.get(id) : undefined;
    const session = dto && input.sessions[dto.blockId];
    const entry = dto && input.projections.get(dto.blockId);
    const projected = shown.get(id), baseline = baselines.get(id);
    if (!dto || !entry || !projected || !baseline || session?.projection !== 'ready'
      || session.pendingId !== dto.id || session.revision !== dto.revision || !root.content.eq(baseline.content)) {
      roots.push(root);
      return;
    }
    keptBlockIds.add(dto.blockId);
    const history = entry.historyRootId ? shown.get(entry.historyRootId) : undefined;
    if (history) roots.push(history);
    // 批注、缩进这类根块属性可能在别处变了；显示本身改过的属性不动。
    const attrs = { ...projected.attrs };
    for (const key of Object.keys(root.attrs)) {
      if (JSON.stringify(root.attrs[key]) !== JSON.stringify(baseline.attrs[key])) attrs[key] = root.attrs[key];
    }
    roots.push(projected.type.create(attrs, projected.content, projected.marks));
  });
  return { document: input.document.copy(Fragment.from(roots)), keptBlockIds };
}
