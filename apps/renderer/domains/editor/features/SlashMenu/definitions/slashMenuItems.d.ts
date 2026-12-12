import type { Editor, Range } from '@tiptap/core';
import type { Component } from 'vue';
import type { EditorMessageResolver } from '../../../definitions/editorMessages';
import type { SlashMenuMatchCandidate } from '../functions/matchSlashMenuItem';

/** 格式栏传光标处的空范围，斜杠菜单传触发词范围，两者调用同一条插入命令。 */
export interface SlashMenuItem extends SlashMenuMatchCandidate {
  readonly id: string;
  readonly group: string;
  readonly iconComponent: Component;
  readonly command: (context: { editor: Editor; range: Range }) => boolean | void | Promise<void>;
}

export declare function createSlashMenuItems(editorMessage: EditorMessageResolver): {
  items: readonly SlashMenuItem[];
  groupOrder: readonly string[];
};
