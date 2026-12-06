import type { CanvasCard, CanvasTextDocument } from '@plugin/canvas/shared';

export type CanvasTextCard = Extract<CanvasCard, { type: 'text' }>;

/** 项目里的一个文件夹；`parentId` 为 null 表示在项目根目录下。 */
export interface CanvasProjectFolder {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
}

/** 面板“保存位置”下拉里的一项；`id` 为 null 表示项目根目录。 */
export interface CanvasFolderChoice {
  readonly id: string | null;
  readonly label: string;
}

/**
 * 不能存为文档的原因。图片与文档引用的节点在 Markdown 文档里另有归属与身份，
 * 第一版不搬运，直接说明原因（用户 2026-12-05 定）。
 */
export type CanvasConversionBlock = 'locked' | 'image' | 'reference';

/** 保存成功或撤销之后底部状态区的提示；`actionId` 是那次转换的请求编号，用于只撤这一步。 */
export type CanvasConversionNotice =
  | {
      readonly kind: 'saved';
      readonly name: string;
      readonly documentId: string;
      readonly actionId: string;
    }
  | { readonly kind: 'restored'; readonly name: string; readonly documentId: string }
  | { readonly kind: 'deleted'; readonly name: string };

/** 等用户确认删除的那篇文档：在点“删除文档”时取下，提示到时消失也不影响确认框。 */
export interface CanvasConversionDeleteTarget {
  readonly name: string;
  readonly documentId: string;
}

export interface CanvasDocumentConversionPort {
  /** 当前项目；画布不在项目里时为 null。 */
  readProjectId(): string | null;
  /** 项目全部文件夹，以及画布自己所在的文件夹（作默认保存位置）。 */
  listFolders(input: { readonly projectId: string; readonly documentId: string }): Promise<{
    readonly folders: readonly CanvasProjectFolder[];
    readonly documentParentId: string | null;
  }>;
  /** 新建 Markdown 文档并写入正文；同名时宿主拒绝，抛出可直接显示的说明。 */
  createDocument(input: {
    readonly projectId: string;
    readonly parentId: string | null;
    readonly name: string;
    readonly markdown: string;
  }): Promise<string>;
  /** 删除文档（与侧边栏删除相同，界面上没有恢复入口）。 */
  deleteDocument(documentId: string): Promise<void>;
  /** 卡片正文转 Markdown 文本；含图片或文档引用的卡在打开面板前已被拦下。 */
  toMarkdown(content: CanvasTextDocument): string;
}
