import type { Node } from '@tiptap/core';

export interface TimestampNodeOptions {
  getCurrentPlayTime: (() => number) | null;
}

export const TimestampNode: Node<TimestampNodeOptions, Record<string, never>>;
