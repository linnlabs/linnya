import type { WorkspaceNode } from '../../../definitions/workspaceTree';

/** 文件树界面上的一行。展开的目录拍平成一列，层级信息随行携带。 */
export interface FileTreeRow {
  readonly node: WorkspaceNode;
  /** 在同级里的序号（从 1 起）与同级个数，供 aria-posinset / aria-setsize。 */
  readonly position: number;
  readonly setSize: number;
  /** 拖到这一行上时由哪个目录接收：最近的真实目录，含这一行自己；null 表示项目根目录。 */
  readonly dropFolder: WorkspaceNode | null;
  /** 在整棵树里的纵向位置。 */
  readonly top: number;
}
