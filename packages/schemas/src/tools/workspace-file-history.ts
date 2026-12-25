import { z } from 'zod';
import {
  NonBlankStringSchema,
  NonEmptyStringSchema,
  NonNegativeIntegerSchema,
  PositiveIntegerSchema,
  TrimmedStringSchema,
} from '../scalar-schemas';

import {
  WorkspaceFileNodeSourceSchema,
  WorkspaceFileNodeTypeSchema,
  WorkspaceReadFileCitationMetadataSchema,
} from './workspace-file';
import {
  WorkspaceDocumentCitationDiagnosticSchema,
  WorkspaceDocumentReadDataSchema,
} from './workspace-document-read';

/**
 * 这批事件写入时 read_file 的上限（默认 20000、最多 120000）。历史合同必须冻结当时的值：
 * 现行上限后来改成按行的 2000，若沿用现行常量，旧事件会被新规则拒绝。
 */
const HISTORICAL_READ_FILE_DEFAULT_LIMIT = 20_000;
const HISTORICAL_READ_FILE_MAX_LIMIT = 120_000;

const NonNegativeNumberSchema = z.number().finite().nonnegative();

/**
 * locator 上线前已经持久化的 Workspace 文件工具事件合同。
 *
 * 这里只服务 Renderer/history replay admission；live 工具参数和结果禁止引用本文件，
 * 避免旧 path 重新进入模型可调用合同。
 */

export const HistoricalWorkspaceFileEntrySchema = z.object({
  name: TrimmedStringSchema,
  path: TrimmedStringSchema,
  inode: TrimmedStringSchema,
  type: WorkspaceFileNodeTypeSchema,
  source: WorkspaceFileNodeSourceSchema,
  is_virtual: z.boolean(),
  parent_id: TrimmedStringSchema.nullable(),
  updated_at: NonNegativeNumberSchema,
  resource_uri: TrimmedStringSchema.refine(
    value => value.startsWith('asset://assets/'),
    'Historical Workspace asset resource URI must use asset://assets/<asset_id>',
  ).optional(),
}).strict();

const HistoricalWorkspaceFileDocumentAliasSchema = z.object({
  id: TrimmedStringSchema,
  title: TrimmedStringSchema,
  type: WorkspaceFileNodeTypeSchema,
  parentId: TrimmedStringSchema.nullable(),
  path: TrimmedStringSchema,
  inode: TrimmedStringSchema,
}).strict();

export const HistoricalWorkspaceListFilesArgsSchema = z.object({
  path: TrimmedStringSchema.default('/'),
  inode: TrimmedStringSchema.optional(),
  limit: PositiveIntegerSchema.max(200).default(80),
  offset: NonNegativeIntegerSchema.default(0),
  include_system_nodes: z.boolean().default(false),
}).strict();

export const HistoricalWorkspaceListFilesResultSchema = z.object({
  data: z.object({
    path: TrimmedStringSchema,
    inode: TrimmedStringSchema.optional(),
    parent_inode: TrimmedStringSchema.optional(),
    entries: z.array(HistoricalWorkspaceFileEntrySchema),
    documents: z.array(HistoricalWorkspaceFileDocumentAliasSchema),
    total_count: NonNegativeIntegerSchema,
    offset: NonNegativeIntegerSchema,
    has_more: z.boolean(),
    include_system_nodes: z.boolean(),
  }).strict().superRefine((data, context) => {
    if (data.entries.length !== data.documents.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['documents'],
        message: 'historical documents must describe every listed entry',
      });
    }
    const expectedHasMore = data.offset + data.entries.length < data.total_count;
    if (data.has_more !== expectedHasMore) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['has_more'],
        message: 'historical has_more must agree with offset, entries, and total_count',
      });
    }
  }),
  observation: TrimmedStringSchema,
}).strict();

const HistoricalWorkspaceReadFileArgsInputSchema = z.object({
  path: TrimmedStringSchema.optional(),
  inode: TrimmedStringSchema.optional(),
  offset: NonNegativeIntegerSchema.optional(),
  limit: PositiveIntegerSchema.max(HISTORICAL_READ_FILE_MAX_LIMIT).optional(),
  view: z.enum(['text', 'document']).default('text'),
}).strict().superRefine((args, context) => {
  if (!args.path && !args.inode) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['path'],
      message: 'historical path or inode is required',
    });
  }
});

export const HistoricalWorkspaceReadFileArgsSchema = HistoricalWorkspaceReadFileArgsInputSchema
  .transform(args => ({
    view: args.view,
    path: args.path,
    inode: args.inode,
    offset: args.offset ?? 0,
    limit: args.limit ?? HISTORICAL_READ_FILE_DEFAULT_LIMIT,
  }));

export const HistoricalWorkspaceReadFileLifecycleArgsSchema = z.object({
  path: z.string().optional(),
  inode: z.string().optional(),
}).catchall(z.unknown());

const HistoricalWorkspaceReadFileCitationFieldsSchema = {
  citations: WorkspaceReadFileCitationMetadataSchema.optional(),
  citation_diagnostics: z.array(WorkspaceDocumentCitationDiagnosticSchema).optional(),
};

interface HistoricalCitationBearingData {
  readonly citations?: z.infer<typeof WorkspaceReadFileCitationMetadataSchema>;
  readonly citation_diagnostics?: readonly z.infer<typeof WorkspaceDocumentCitationDiagnosticSchema>[];
}

function requirePairedHistoricalCitationFields(
  data: HistoricalCitationBearingData,
  context: z.RefinementCtx,
): void {
  if ((data.citations === undefined) !== (data.citation_diagnostics === undefined)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['citations'],
      message: 'historical citations and citation_diagnostics must appear together',
    });
  }
}

function requireHistoricalWindow(data: {
  readonly offset: number;
  readonly has_more: boolean;
  readonly next_offset?: number;
}, context: z.RefinementCtx): void {
  if (data.has_more !== (data.next_offset !== undefined)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['next_offset'],
      message: 'historical next_offset must exist exactly when has_more is true',
    });
  }
  if (data.next_offset !== undefined && data.next_offset <= data.offset) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['next_offset'],
      message: 'historical next_offset must advance beyond offset',
    });
  }
}

const HistoricalWorkspaceReadFileContentTypeSchema = TrimmedStringSchema;

const HistoricalWorkspaceReadFileVfsResultSchema = z.object({
  data: z.object({
    path: TrimmedStringSchema,
    inode: TrimmedStringSchema,
    content_type: HistoricalWorkspaceReadFileContentTypeSchema,
    node: HistoricalWorkspaceFileEntrySchema,
    offset: NonNegativeIntegerSchema,
    limit: PositiveIntegerSchema.max(HISTORICAL_READ_FILE_MAX_LIMIT),
    truncated: z.boolean(),
    has_more: z.boolean(),
    next_offset: NonNegativeIntegerSchema.optional(),
    ...HistoricalWorkspaceReadFileCitationFieldsSchema,
  }).strict().superRefine((data, context) => {
    if (data.path !== data.node.path) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['path'],
        message: 'historical path must match node.path',
      });
    }
    if (data.inode !== data.node.inode) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['inode'],
        message: 'historical inode must match node.inode',
      });
    }
    requireHistoricalWindow(data, context);
    requirePairedHistoricalCitationFields(data, context);
  }),
  observation: NonBlankStringSchema,
}).strict();

const HistoricalWorkspaceReadFileConversationTextResultSchema = z.object({
  data: z.object({
    source: z.literal('conversation_file'),
    path: TrimmedStringSchema,
    relative_path: TrimmedStringSchema,
    file_name: TrimmedStringSchema,
    content_type: z.enum(['text/plain', 'text/markdown', 'application/json']),
    offset: NonNegativeIntegerSchema,
    limit: PositiveIntegerSchema.max(HISTORICAL_READ_FILE_MAX_LIMIT),
    truncated: z.boolean(),
    has_more: z.boolean(),
    next_offset: NonNegativeIntegerSchema.optional(),
  }).strict().superRefine((data, context) => {
    if (data.path !== data.relative_path) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['path'],
        message: 'historical conversation path must match relative_path',
      });
    }
    requireHistoricalWindow(data, context);
  }),
  observation: NonBlankStringSchema,
}).strict();

/** 历史 event 已把 modelInput 消费为 attachments，因此 replay result 不再要求该运行期字段。 */
const HistoricalWorkspaceReadFileConversationImageEventResultSchema = z.object({
  data: z.object({
    source: z.literal('conversation_file'),
    path: TrimmedStringSchema,
    relative_path: TrimmedStringSchema,
    file_name: TrimmedStringSchema,
    content_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  }).strict().superRefine((data, context) => {
    if (data.path !== data.relative_path) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['path'],
        message: 'historical conversation path must match relative_path',
      });
    }
  }),
  observation: NonBlankStringSchema,
}).strict();

const HistoricalWorkspaceReadFileDocumentResultSchema = z.object({
  data: z.object({
    source: z.literal('workspace_document'),
    path: TrimmedStringSchema,
    inode: TrimmedStringSchema,
    content_type: z.literal('application/vnd.linnya.document-view'),
    document: WorkspaceDocumentReadDataSchema,
    ...HistoricalWorkspaceReadFileCitationFieldsSchema,
  }).strict().superRefine(requirePairedHistoricalCitationFields),
  observation: NonBlankStringSchema,
  observationPreviewMeta: z.object({
    document_name: TrimmedStringSchema,
    doc_type: TrimmedStringSchema,
  }).strict(),
}).strict();

export const HistoricalWorkspaceReadFileEventResultSchema = z.union([
  HistoricalWorkspaceReadFileVfsResultSchema,
  HistoricalWorkspaceReadFileConversationTextResultSchema,
  HistoricalWorkspaceReadFileConversationImageEventResultSchema,
  HistoricalWorkspaceReadFileDocumentResultSchema,
]);

/** 后端从旧 RuntimeEvent 读取 citation owner facts 时使用，不接纳完整工具运行结果。 */
export const HistoricalWorkspaceReadFileEventDataSchema = z.union([
  HistoricalWorkspaceReadFileVfsResultSchema.shape.data,
  HistoricalWorkspaceReadFileConversationTextResultSchema.shape.data,
  HistoricalWorkspaceReadFileConversationImageEventResultSchema.shape.data,
  HistoricalWorkspaceReadFileDocumentResultSchema.shape.data,
]);

export const HistoricalWorkspaceFileLifecycleArgsSchema = z.object({
  path: z.string().optional(),
  inode: z.string().optional(),
}).catchall(z.unknown());

export const HistoricalWorkspaceWriteFileArgsSchema = z.object({
  path: TrimmedStringSchema.optional(),
  inode: TrimmedStringSchema.optional(),
  content: z.string(),
}).strict().superRefine((args, context) => {
  if (!args.path && !args.inode) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['path'],
      message: 'historical path or inode is required',
    });
  }
});

const HistoricalWorkspaceDocumentDiagnosticSchema = z.object({
  severity: z.enum(['error', 'warning', 'info']),
  code: TrimmedStringSchema,
  message: TrimmedStringSchema,
  target: TrimmedStringSchema.optional(),
}).strict();

const HistoricalWorkspaceWriteFileResultSchema = z.object({
  data: z.object({
    path: TrimmedStringSchema,
    inode: TrimmedStringSchema,
    operation: z.enum(['create', 'update']),
    documentId: TrimmedStringSchema,
    node: HistoricalWorkspaceFileEntrySchema,
    diagnostics: z.array(HistoricalWorkspaceDocumentDiagnosticSchema).max(20).readonly().optional(),
    diagnosticsTruncatedCount: PositiveIntegerSchema.optional(),
  }).strict().superRefine(requireHistoricalWorkspaceMutationIdentity),
  observation: TrimmedStringSchema,
}).strict();

export { HistoricalWorkspaceWriteFileResultSchema };

export const HistoricalWorkspaceEditFileArgsSchema = z.object({
  path: TrimmedStringSchema.optional(),
  inode: TrimmedStringSchema.optional(),
  old_string: NonEmptyStringSchema,
  new_string: z.string(),
  replace_all: z.boolean().default(false),
}).strict().superRefine((args, context) => {
  if (!args.path && !args.inode) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['path'],
      message: 'historical path or inode is required',
    });
  }
  if (args.old_string === args.new_string) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['new_string'],
      message: 'historical new_string must differ from old_string',
    });
  }
});

export const HistoricalWorkspaceEditFileResultSchema = z.object({
  data: z.object({
    path: TrimmedStringSchema,
    inode: TrimmedStringSchema,
    documentId: TrimmedStringSchema,
    node: HistoricalWorkspaceFileEntrySchema,
    replaced: PositiveIntegerSchema,
    diagnostics: z.array(HistoricalWorkspaceDocumentDiagnosticSchema).max(20).readonly().optional(),
    diagnosticsTruncatedCount: PositiveIntegerSchema.optional(),
  }).strict().superRefine(requireHistoricalWorkspaceMutationIdentity),
  observation: TrimmedStringSchema,
}).strict();

function requireHistoricalWorkspaceMutationIdentity(data: {
  readonly path: string;
  readonly inode: string;
  readonly documentId: string;
  readonly node: z.infer<typeof HistoricalWorkspaceFileEntrySchema>;
  readonly diagnostics?: readonly z.infer<typeof HistoricalWorkspaceDocumentDiagnosticSchema>[];
  readonly diagnosticsTruncatedCount?: number;
}, context: z.RefinementCtx): void {
  if (data.path !== data.node.path) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['path'],
      message: 'historical path must match node.path',
    });
  }
  if (data.inode !== data.node.inode) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['inode'],
      message: 'historical inode must match node.inode',
    });
  }
  if (data.inode !== `workspace:${data.documentId}`) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['documentId'],
      message: 'historical documentId must match the workspace inode',
    });
  }
  if (data.diagnosticsTruncatedCount !== undefined && !data.diagnostics?.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['diagnosticsTruncatedCount'],
      message: 'historical truncated diagnostics require visible diagnostics',
    });
  }
}

export const HistoricalWorkspaceGrepLifecycleArgsSchema = z.object({
  pattern: z.string().optional(),
  path: z.string().optional(),
  inode: z.string().optional(),
}).catchall(z.unknown());

export const HistoricalWorkspaceGrepArgsSchema = z.object({
  pattern: TrimmedStringSchema,
  path: TrimmedStringSchema.default('/'),
  inode: TrimmedStringSchema.optional(),
  case_sensitive: z.boolean().default(false),
  max_results: PositiveIntegerSchema.max(500).default(50),
  max_indexed_nodes: PositiveIntegerSchema.max(20_000).default(5_000),
}).strict();

const HistoricalWorkspaceGrepMatchSchema = z.object({
  path: TrimmedStringSchema,
  inode: TrimmedStringSchema,
  name: TrimmedStringSchema,
  type: WorkspaceFileNodeTypeSchema,
  source: WorkspaceFileNodeSourceSchema,
  line: PositiveIntegerSchema,
  column: PositiveIntegerSchema,
  preview: z.string(),
}).strict();

const HistoricalWorkspaceGrepIndexSchema = z.object({
  available: z.boolean(),
  indexed_nodes: NonNegativeIntegerSchema.optional(),
  skipped_fresh_nodes: NonNegativeIntegerSchema.optional(),
  visited_nodes: NonNegativeIntegerSchema.optional(),
  truncated_indexing: z.boolean().optional(),
  truncated_files: NonNegativeIntegerSchema.optional(),
}).strict();

export const HistoricalWorkspaceGrepResultSchema = z.object({
  data: z.object({
    pattern: TrimmedStringSchema,
    searched_path: TrimmedStringSchema,
    matches: z.array(HistoricalWorkspaceGrepMatchSchema),
    total_count: NonNegativeIntegerSchema,
    truncated: z.boolean(),
    index: HistoricalWorkspaceGrepIndexSchema.optional(),
  }).strict().superRefine((data, context) => {
    if (data.total_count !== data.matches.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['total_count'],
        message: 'historical total_count must equal matches.length',
      });
    }
  }),
  observation: TrimmedStringSchema,
}).strict();
