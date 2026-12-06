import type {
  MarkdownBlockExtractionCommit,
  MarkdownBlockExtractionPreview,
  MarkdownBlockExtractionRequest,
  MarkdownBlockExtractionResult,
} from '@app/schemas';

export type ReadyNoteExtractionPreview = Extract<MarkdownBlockExtractionPreview, { status: 'ready' }>;
export type NoteExtractionKeep = MarkdownBlockExtractionCommit['keep'];

/** 生成说明文字要读的预览字段。写成只读：对话框直接把只读的状态传进来。 */
export interface NoteExtractionSummary {
  readonly kind: ReadyNoteExtractionPreview['kind'];
  readonly label: string;
  readonly endBefore: string | null;
  readonly blockCount: number;
  readonly subsections: readonly string[];
  readonly referenceCount: number;
  readonly annotationCount: number;
}

export interface NoteExtractionFolder {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
}

/** 下拉里的一个文件夹：按完整路径显示，同名文件夹靠路径区分；项目根目录的 id 为 null。 */
export interface NoteExtractionFolderChoice {
  readonly id: string | null;
  readonly label: string;
}

export interface NoteExtractionPort {
  readonly preview: (request: MarkdownBlockExtractionRequest) => Promise<MarkdownBlockExtractionPreview>;
  readonly extract: (request: MarkdownBlockExtractionCommit) => Promise<MarkdownBlockExtractionResult>;
  readonly listFolders: (request: { readonly projectId: string; readonly documentId: string }) => Promise<{
    readonly folders: readonly NoteExtractionFolder[];
    /** 原文所在文件夹，作为默认位置；项目根目录为 null。 */
    readonly documentParentId: string | null;
  }>;
}
