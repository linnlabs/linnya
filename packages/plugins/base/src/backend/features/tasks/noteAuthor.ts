import { z } from 'zod';

// 名称是留言时的快照。没有登记名称的 Agent 和用户都没有名称，只有前者有对话身份。
export const noteAuthor = z.object({
  authorLabel: z.string().nullable(),
  authorConversationId: z.string().nullable(),
});
export type NoteAuthor = z.infer<typeof noteAuthor>;

export function cliAuthorLabel(author: NoteAuthor) {
  return author.authorLabel ?? author.authorConversationId ?? '用户';
}

/** 界面按身份本地化；给 Agent 的标识只在输出时补齐，不进入审核、交接和重放快照。 */
export function presentNote<T extends NoteAuthor>(entry: T, audience: 'ui' | 'cli') {
  const { authorConversationId, authorLabel, ...activity } = entry;
  const authorKind = authorConversationId === null ? ('user' as const) : ('agent' as const);
  return {
    ...activity,
    authorKind,
    authorLabel: audience === 'cli' ? cliAuthorLabel(entry) : authorLabel,
  };
}
