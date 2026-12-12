/**
 * 侧栏文件树的键盘操作合同（WAI-ARIA 树视图模式）。
 * 键盘只在“看得见的节点”之间移动：折叠目录里的节点不参与，顺序与界面从上到下一致。
 */
export interface FileTreeKeyboardNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly isFolder: boolean;
  readonly isExpanded: boolean;
}

/** 按键里与树操作有关的部分；KeyboardEvent 直接满足。 */
export interface FileTreeKeyInput {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

export type FileTreeKeyAction =
  /** 焦点移到另一个节点。 */
  | { readonly kind: 'focus'; readonly nodeId: string }
  /** 展开收起的目录，或收起展开的目录；焦点不动。 */
  | { readonly kind: 'toggle-expanded'; readonly nodeId: string }
  /** 等同鼠标单击：文件打开，目录展开或收起。 */
  | { readonly kind: 'activate'; readonly nodeId: string }
  /** 打开节点的“更多”菜单。 */
  | { readonly kind: 'open-menu'; readonly nodeId: string }
  /** 进入这一行的改名，等同菜单里的“重命名”；节点没有改名能力时由调用方忽略。 */
  | { readonly kind: 'rename'; readonly nodeId: string };
