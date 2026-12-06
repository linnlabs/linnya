import type { Node } from '@tiptap/core';

// 保留 JS 实现的公开扩展合同，让小节引用的业务测试使用生产标题节点而不是另造 schema。
export interface HeadingBlockOptions {
  HTMLAttributes: Record<string, unknown>;
  levels: readonly number[];
}

export const HeadingBlock: Node<HeadingBlockOptions, Record<string, never>>;
export default HeadingBlock;
