/**
 * @file EditFileTool.ts
 * @description 对 Workspace Path Layer 文件执行 exact string replacement。
 */

import { BaseTool, type ToolContext, type ToolParameterSchema } from '../../types';
import {
  WorkspaceEditFileArgsSchema,
  WorkspaceEditFileResultSchema,
  formatWorkspaceFileLocator,
  type WorkspaceEditFileResult,
} from '@app/schemas';
import { readWorkspaceVfsNode } from '../../../features/workspace/vfs/orchestration/readWorkspaceVfsNode';
import { resolveWorkspaceVfsNode } from '../../../features/workspace/vfs/orchestration/resolveWorkspaceVfsNode';
import { writeWorkspaceDocumentFile } from '../../../features/workspace/document-file-write/orchestration/writeWorkspaceDocumentFile';
import { createWorkspaceDocumentFileWriteProviderResolver } from '../../../app-hosts/linnya/adapters/document-file-write/createWorkspaceDocumentFileWriteProviderResolver';
import { ensureWorkspaceServiceToolContext } from '../shared/workspaceToolContext';
import { resolveWorkspaceFileToolRuntime } from '../shared/fileToolContext';
import { admitDocumentPropertySection, DocumentPropertySectionError, readDocumentPropertySection } from '../../../app-hosts/linnya/application/document-properties';
import { createFileToolUpdateEntryReader } from '../shared/fileToolOutput';
import { pluginWorkspaceVfsNodeTypeAccessPolicy } from '../../../app-hosts/linnya/plugin-registry/pluginWorkspaceVfsNodeTypeAccessPolicy';
import {
  listDocumentTypeBackendHooks,
  type DocumentTypeBackendHook,
} from '@plugin/backend/documentTypeBackendHook';
import {
  appendDocumentDiagnosticsObservation,
  renderDocumentDiagnostics,
} from '../shared/documentDiagnostics';
import { workspacePathFromLocator } from '../shared/workspaceFileLocator';
import { validateWorkspaceFileToolArguments } from '../shared/workspaceFileToolContract';
import { applyExactTextReplacement, ExactTextReplacementError, type ExactTextReplacementResult } from '../../../features/workspace/document-file-write/functions/applyExactTextReplacement';
import type { WorkspaceDocumentFileWriteResult } from '../../../features/workspace/document-file-write/definitions/workspaceDocumentFileWrite';
import { createFileToolResultCommit } from '../shared/fileToolRecovery';
import { createFileToolActionLedgers } from '../shared/fileToolActionLedger';
import { appendCurrentTextMetrics } from '../shared/textMetricsObservation';

const MAX_EDIT_SOURCE_CHARS = 1_500_000;
const MAX_VISIBLE_EDIT_CHANGES = 50;

function serializeEditFileResult(
  data: WorkspaceEditFileResult['data'],
  observation: string
): string {
  return JSON.stringify(WorkspaceEditFileResultSchema.parse({ data, observation }), null, 2);
}

function listHookFileExtensions(hook: DocumentTypeBackendHook): string[] {
  const extensions = [
    ...(typeof hook.fileExtension === 'string' ? [hook.fileExtension] : []),
    ...(hook.fileExtensions ?? []),
  ]
    .map(extension => extension.trim().toLowerCase())
    .filter(extension => extension.length > 0);
  return Array.from(new Set(extensions));
}

function formatExtensions(extensions: readonly string[]): string {
  return extensions.join('、');
}

function buildEnabledPluginEditHint(): string {
  const pluginParts = listDocumentTypeBackendHooks()
    .filter(hook => hook.writeDocument)
    .map(hook => {
      const extensions = listHookFileExtensions(hook);
      return extensions.length > 0
        ? `${hook.displayName} 使用 ${formatExtensions(extensions)}`
        : '';
    })
    .filter(part => part.length > 0);
  return pluginParts.length > 0 ? `；${pluginParts.join('；')}` : '';
}

export class EditFileTool extends BaseTool {
  readonly name = 'edit_file';
  readonly argumentValidationErrorCode = 'EDIT_FILE_ARGUMENTS_INVALID';
  // 文件可被后续编辑或恢复改变；同参调用必须针对当前内容执行，不能复用对话里的旧成功结果。
  /**
   * 工具名确定后立即建立 loading 卡片；精确替换正文不参与前端增量展示。
   */
  readonly streaming = {
    emitPlaceholder: true,
  } as const;

  get description() {
    return this.buildDescription();
  }

  getDescriptionForContext(): string {
    return this.buildDescription();
  }

  private buildDescription(): string {
    const pluginHint = buildEnabledPluginEditHint();
    return [
      'Performs exact string replacements in a Workspace project file using Linnya paths.',
      'Use read_file first, then pass an exact old_string from the current file content.',
      'Provide exactly one of locator or inode. Never send both.',
      `Supports existing Markdown documents and enabled plugin-owned document files. Use write_file to create new files: Markdown accepts no suffix, .md, or .markdown${pluginHint}.`,
      'The user setting determines whether Markdown edits await review or are applied directly. Check the receipt.',
      'Pending revisions are reflected in current content before user acceptance.',
      'For Markdown citations, copy the exact [@ref] returned by a source tool. Put page or table locators outside the token, for example [@ref] (p. 5); wrap syntax examples in inline code.',
      'Markdown receipts report character and Han counts for actual current full text, including pending revisions and comments. Characters are Unicode code points including whitespace and punctuation; Han uses Unicode Script=Han. Counts are not the replacement length.',
      'The diff shows the requested text change before document normalization; read_file returns the current text for further exact edits.',
      'The edit will fail if old_string is not unique unless replace_all=true.',
      'For Markdown only, an exact miss may match one uniquely located escape-equivalent spelling after the document owner verifies unchanged Markdown semantics. Whitespace, lists, citations and code are not guessed; replace_all does not apply to equivalent matches.',
      'Success returns changed line ranges and a compact unified diff; stale or ambiguous input returns reread hints.',
      'Only workspace:/... locators are valid here. conversation:/... and file:///... belong to read_file and will be rejected.',
    ].join('\n');
  }

  private buildLocatorParameterDescription(): string {
    return `要编辑的已有 Workspace locator，只能使用 workspace:/...。与 inode 二选一。Markdown 文件可以是无后缀、.md 或 .markdown${buildEnabledPluginEditHint()}。`;
  }

  // 模型目录使用各协议共有的顶层 object；互斥身份等跨字段规则由下方正式 admission 执行。
  // 顶层 oneOf 会被 Anthropic 拒绝，不能把执行校验的分支复制到模型输入 schema。
  readonly parameters: ToolParameterSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      locator: {
        type: 'string',
        minLength: 1,
        description:
          '要编辑的已有 Workspace locator。只能使用 workspace:/...；与 inode 二选一。Markdown 文件可以是无后缀、.md 或 .markdown；插件文档格式由已启用插件贡献。',
      },
      inode: {
        type: 'string',
        minLength: 1,
        description: '已有 Workspace 节点的稳定 inode。与 locator 二选一。',
      },
      old_string: {
        type: 'string',
        minLength: 1,
        description: '要替换的精确原文。',
      },
      new_string: {
        type: 'string',
        description: '替换后的文本。',
      },
      replace_all: {
        type: 'boolean',
        default: false,
        description: '是否替换所有匹配项。默认 false。',
      },
    },
    required: ['old_string', 'new_string'],
  };

  getParametersForContext(): ToolParameterSchema {
    return {
      ...this.parameters,
      properties: {
        ...this.parameters.properties,
        locator: {
          type: 'string',
          minLength: 1,
          description: this.buildLocatorParameterDescription(),
        },
      },
    };
  }

  protected override validateArguments(args: Record<string, unknown>): {
    success: boolean;
    error?: string;
  } {
    return validateWorkspaceFileToolArguments({
      args,
      schema: WorkspaceEditFileArgsSchema,
      errorCode: this.argumentValidationErrorCode,
      toolName: this.name,
      example: {
        locator: 'workspace:/report.md',
        old_string: 'exact current text',
        new_string: 'replacement',
      },
    });
  }

  getExecutionSummary(output: string): string {
    try {
      const parsed = WorkspaceEditFileResultSchema.parse(JSON.parse(output));
      return `edit_file：${parsed.data.locator}，替换 ${parsed.data.replaced} 处`;
    } catch {
      return 'edit_file：结果格式异常，未能确认提交回执。';
    }
  }

  async run(args: Record<string, unknown>, context: ToolContext): Promise<string> {
    const parsedArgs = WorkspaceEditFileArgsSchema.parse(args);
    const { locator, inode } = parsedArgs;
    const path = locator ? workspacePathFromLocator(locator) : undefined;
    let oldString = parsedArgs.old_string;
    let newString = parsedArgs.new_string;

    const runtime = resolveWorkspaceFileToolRuntime(context);
    const resolved = await resolveWorkspaceVfsNode({
      db: runtime.db,
      projectId: runtime.projectId,
      conversationId: runtime.conversationId,
      instanceId: runtime.instanceId,
      nodeTypeAccessPolicy: pluginWorkspaceVfsNodeTypeAccessPolicy,
      ...(inode ? { inode } : { path }),
    });
    if (!resolved.ok) {
      throw new Error(resolved.hint ? `${resolved.message} ${resolved.hint}` : resolved.message);
    }
    const node = resolved.node;
    const read = await readWorkspaceVfsNode({
      db: runtime.db,
      projectId: runtime.projectId,
      conversationId: runtime.conversationId,
      instanceId: runtime.instanceId,
      inode: node.inode,
      maxChars: MAX_EDIT_SOURCE_CHARS + 1,
      nodeTypeAccessPolicy: pluginWorkspaceVfsNodeTypeAccessPolicy,
    });
    if (!read.ok) {
      throw new Error(read.hint ? `${read.message} ${read.hint}` : read.message);
    }
    if (read.truncated) {
      throw new Error(
        '文件过大，edit_file 无法安全执行全文 exact replacement。请先缩小文件或使用更小范围的专用编辑能力。'
      );
    }

    const databaseService = context.databaseService;
    if (!databaseService) {
      throw new Error('Workspace database not available in tool context.');
    }
    const db = databaseService.getDb();
    // 属性段不在正文里：原样带回的去掉；改过的，或只剩属性段可替换时，拒绝并提示改用 linnya props。
    const nodeLocator = formatWorkspaceFileLocator(node.path);
    const propertySection = readDocumentPropertySection(db, runtime.projectId, node.id);
    oldString = admitDocumentPropertySection(oldString, propertySection, nodeLocator);
    newString = admitDocumentPropertySection(newString, propertySection, nodeLocator);
    if (oldString.trim() === '' && parsedArgs.old_string.trim() !== '') throw new DocumentPropertySectionError(nodeLocator);
    const resolvedContext = ensureWorkspaceServiceToolContext(context);
    const resolveProvider = createWorkspaceDocumentFileWriteProviderResolver({
      db,
      context: resolvedContext.context,
      resultCommit: createFileToolResultCommit(context, this.name, write => serialize(write)),
      ...createFileToolActionLedgers(context, db),
      ...(context.workspaceMutationPublisher
        ? { mutationPublisher: context.workspaceMutationPublisher }
        : {}),
    });
    const identity = {
      documentId: node.id, documentName: node.name, documentType: node.type,
      projectId: runtime.projectId, path: node.path, inode: node.inode,
    };
    const provider = resolveProvider(node.type);
    const prepared = provider?.enabled && provider.prepareEdit
      ? await provider.prepareEdit({ identity, currentText: read.text }) : undefined;
    const editText = prepared?.text ?? read.text;
    // 批注里记着正文的原话：先只在正文里找（原样、再是等价拼写），正文没有才看附带内容。
    const ignoredRanges = provider?.enabled ? provider.locateAttachedText?.(editText) ?? [] : [];
    const exact = { source: editText, oldString, newString, replaceAll: parsedArgs.replace_all };
    let replacement: ExactTextReplacementResult;
    try {
      replacement = replaceIfFound({ ...exact, ignoredRanges })
        ?? await replaceEquivalentText()
        ?? applyExactTextReplacement(exact);
    } catch (error) {
      // 想改的是属性段里的一行（它不在正文里）：给出 CLI 用法，而不是笼统的“没找到”。
      if (isOldStringNotFound(error) && oldString.trim() && propertySection?.includes(oldString.trim())) {
        throw new DocumentPropertySectionError(nodeLocator);
      }
      throw error;
    }

    async function replaceEquivalentText(): Promise<ExactTextReplacementResult | null> {
      const equivalent = provider?.enabled && provider.resolveEquivalentEditText
        ? await provider.resolveEquivalentEditText({ source: editText, oldString, ignoredRanges }) : null;
      return equivalent === null ? null : applyExactTextReplacement({
        source: editText, oldString: equivalent, newString, replaceAll: false, ignoredRanges,
      });
    }

    const expectedSourceKey = prepared?.sourceKey ?? readMetadataString(read.metadata, 'sourceKey');
    const readEntry = createFileToolUpdateEntryReader(db, node);
    const serialize = (write: WorkspaceDocumentFileWriteResult): string => {
      const diagnostics = renderDocumentDiagnostics(write.diagnostics);
      const changes = replacement.changes.slice(0, MAX_VISIBLE_EDIT_CHANGES);
      const changesTruncatedCount = replacement.changes.length - changes.length;
      return serializeEditFileResult(
        {
          ...diagnostics.data,
          source_kind: 'workspace_vfs',
          locator: formatWorkspaceFileLocator(node.path),
          inode: node.inode,
          documentId: node.id,
          node: readEntry(),
          ...(write.changed !== undefined ? { changed: write.changed } : {}),
          ...(write.textMetrics ? { text_metrics: write.textMetrics } : {}),
          replaced: replacement.count,
          changes,
          ...(changesTruncatedCount > 0 ? { changesTruncatedCount } : {}),
          diff: replacement.diff,
          ...(replacement.diffTruncated ? { diffTruncated: true } : {}),
        },
        // data.diff 不会自动进入模型上下文；复用有界替换差异，不冒充规范化后的全文。
        appendDocumentDiagnosticsObservation(
          `${appendCurrentTextMetrics(write.observation, write.textMetrics)}\nRequested exact replacement (before document normalization):\n${replacement.diff}`,
          diagnostics
        )
      );
    };
    const write = await writeWorkspaceDocumentFile({
      request: {
        identity,
        content: replacement.text,
        operation: 'edit',
        replacedCount: replacement.count,
        expectedCurrentText: read.text,
        ...(expectedSourceKey ? { expectedSourceKey } : {}),
      },
      resolveProvider,
    });
    return serialize(write);
  }
}

function isOldStringNotFound(error: unknown): boolean {
  return error instanceof ExactTextReplacementError && error.code === 'OLD_STRING_NOT_FOUND';
}

function replaceIfFound(
  params: Parameters<typeof applyExactTextReplacement>[0]
): ExactTextReplacementResult | null {
  try {
    return applyExactTextReplacement(params);
  } catch (error) {
    if (isOldStringNotFound(error)) return null;
    throw error;
  }
}

function readMetadataString(
  metadata: Readonly<Record<string, unknown>> | undefined,
  key: string
): string | null {
  const value = metadata?.[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}
