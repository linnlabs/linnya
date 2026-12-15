import type { Extension } from '@tiptap/core';
import type { Slice } from '@tiptap/pm/model';
import type { PluginKey } from '@tiptap/pm/state';

// 跨 Renderer/Markdown 的业务测试需要此 JS 扩展的公开类型；不改变身份修复规则。
export const ensureUniqueIdsPluginKey: PluginKey<undefined>;
/** existingIds 为目标文档里仍在的节点编号，只有它们对应的副本会换新编号。 */
export function remapPastedNodeIdentities(slice: Slice, existingIds: ReadonlySet<string>): Slice;
export const UniqueIdsExtension: Extension<Record<string, never>, Record<string, never>>;
export default UniqueIdsExtension;
