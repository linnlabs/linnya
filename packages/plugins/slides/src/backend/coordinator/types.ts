import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type {
  PresentationSourceKind,
  TemplateSpec,
  TemplateSummary,
  ThemeSpec,
} from '@plugin/slides/shared';
import type {
  DeckAssembleOptions,
  DeckAssemblerPort,
  ImageSourceResolverPort,
  PptxReaderPort,
} from '@plugin/slides/backend-engine-core';
import type {
  ExportedPresentationFile,
} from '@plugin/slides/backend-engine-core';
import type {
  PresentationDraftErrorKind,
  PresentationDraftRecord,
  PresentationDraftRepositoryPort,
  PresentationDocumentIdentity,
  PresentationDocumentQueryPort,
  PresentationDocumentRecord,
  PresentationPreviewSourceRecord,
  PresentationRenderSourceRecord,
  PresentationRepositoryPort,
  PresentationTemplateRecord,
} from '../persistence';

export interface GeneratePresentationOptions {
  projectId: string;
  parentId?: string;
  authorId?: string;
  conversationId?: string;
  /** 入口绑定好执行者的账本登记口，随新建事务登记第一个版本。 */
  recordDocumentChange?: BackendPluginDocumentChangeRecorder;
}

export interface GeneratePresentationResult {
  nodeId: string;
  versionId: string;
}

export interface TemplateManagerPort {
  importFromPptx(buffer: Buffer, name: string, description?: string): Promise<TemplateSpec>;
  getTheme(templateId: string): Promise<ThemeSpec | null>;
  getTemplate?(templateId: string): Promise<PresentationTemplateRecord | null>;
}

export interface WorkspacePresentationPort {
  createPresentationNode?(options: GeneratePresentationOptions & { title: string }): Promise<string>;
  deletePresentationNode?(nodeId: string): Promise<void>;
  getPresentationProjectId?(nodeId: string): Promise<string | null>;
}

export type {
  DeckAssembleOptions,
  DeckAssemblerPort,
  ExportedPresentationFile,
  ImageSourceResolverPort,
  PresentationDraftErrorKind,
  PresentationDraftRecord,
  PresentationDraftRepositoryPort,
  PresentationDocumentIdentity,
  PresentationDocumentQueryPort,
  PresentationDocumentRecord,
  PresentationPreviewSourceRecord,
  PresentationRenderSourceRecord,
  PresentationRepositoryPort,
  PresentationSourceKind,
  PresentationTemplateRecord,
  PptxReaderPort,
  TemplateSummary,
};
