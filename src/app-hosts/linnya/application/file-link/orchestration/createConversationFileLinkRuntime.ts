import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type Database from 'better-sqlite3';
import {
  CONVERSATION_IMAGE_MAX_BYTES,
  ConversationFileLinkResolutionSchema,
  parseFileLocator,
  type ConversationFileImage,
  type ConversationFileLinkResolution,
  type ConversationFileLinkResolveRequest,
  type ConversationFileLinkRevealRequest,
  type ParsedFileLocator,
} from '@app/schemas';
import { inspectNodePhysicalRegularFile } from 'src/app-hosts/linnya/adapters/file-read/resolveNodePhysicalFileSource';
import { pluginWorkspaceVfsNodeTypeAccessPolicy } from 'src/app-hosts/linnya/plugin-registry/pluginWorkspaceVfsNodeTypeAccessPolicy';
import type { ConversationWorkDirectoryAdmissionPort } from 'src/app-hosts/linnya/application/conversation-lifecycle';
import {
  PhysicalFileReadError,
  resolveConversationFilePath,
} from 'src/app-hosts/linnya/application/file-read';
import {
  ImageInspectionError,
  inspectImageBytes,
  inspectImageFileHeader,
} from 'src/shared/media/image-inspection';
import { inspectSvgDocument } from 'src/shared/media/svg-inspection';
import { resolveWorkspaceVfsNode } from 'src/features/workspace/vfs/orchestration/resolveWorkspaceVfsNode';
import { scaleConversationSvgImageSize } from '../functions/scaleConversationSvgImageSize';
import type { ConversationFileLinkRuntimePort } from '../definitions/conversationFileLinkRuntimePort';

interface ConversationProjectRow {
  readonly project_id: string | null;
}

function projectPhysicalIssue(
  locator: ConversationFileLinkResolveRequest['locator'],
  error: unknown,
): ConversationFileLinkResolution {
  if (!(error instanceof PhysicalFileReadError)) throw error;
  if (error.code === 'READ_FILE_NOT_FOUND') {
    return { state: 'missing', locator, issue_code: 'target_missing' };
  }
  if (error.code === 'READ_FILE_OS_ACCESS_DENIED') {
    return { state: 'unavailable', locator, issue_code: 'os_access_denied' };
  }
  if (error.code === 'READ_FILE_NOT_REGULAR_FILE' || error.code === 'READ_FILE_LOCATOR_INVALID') {
    return { state: 'unavailable', locator, issue_code: 'target_not_regular_file' };
  }
  throw error;
}

function hostAbsolutePath(parsed: Extract<ParsedFileLocator, { kind: 'file' }>): string {
  const absolutePath = fileURLToPath(parsed.url);
  if (absolutePath.includes('\0')) {
    throw new PhysicalFileReadError('READ_FILE_LOCATOR_INVALID', 'file locator 解码后包含 NUL。');
  }
  return absolutePath;
}

async function withPhysicalTarget<T>(input: {
  readonly parsed: Extract<ParsedFileLocator, { kind: 'conversation' | 'file' }>;
  readonly conversationId: string;
  readonly admission: ConversationWorkDirectoryAdmissionPort;
  readonly use: (target: {
    readonly absolutePath: string;
    readonly scope: { readonly kind: 'host' } | { readonly kind: 'conversation'; readonly rootPath: string };
  }) => Promise<T>;
}): Promise<T> {
  if (input.parsed.kind === 'file') {
    return input.use({
      absolutePath: hostAbsolutePath(input.parsed),
      scope: { kind: 'host' },
    });
  }
  const conversationParsed = input.parsed;
  return input.admission.withAdmission(
    { conversationId: input.conversationId },
    directory => input.use({
      absolutePath: path.resolve(directory.absolutePath, ...conversationParsed.relativePath.split('/')),
      scope: { kind: 'conversation', rootPath: directory.absolutePath },
    }),
  );
}

export function createConversationFileLinkRuntime(input: {
  readonly db: Database.Database;
  readonly conversationWorkDirectoryAdmission: ConversationWorkDirectoryAdmissionPort;
  readonly maxImagePixels: number;
}): ConversationFileLinkRuntimePort {
  const readConversationProject = input.db.prepare<[string], ConversationProjectRow>(`
    SELECT project_id
    FROM conversations
    WHERE conversation_id = ?
    LIMIT 1
  `);

  async function resolveWorkspace(
    request: ConversationFileLinkResolveRequest,
    parsed: Extract<ParsedFileLocator, { kind: 'workspace' }>,
  ): Promise<ConversationFileLinkResolution> {
    const projectId = readConversationProject.get(request.conversation_id)?.project_id?.trim();
    if (!projectId) {
      return {
        state: 'unavailable',
        locator: parsed.locator,
        issue_code: 'conversation_project_missing',
      };
    }
    const resolved = await resolveWorkspaceVfsNode({
      db: input.db,
      projectId,
      conversationId: request.conversation_id,
      instanceId: 'default',
      includeSystemNodes: true,
      nodeTypeAccessPolicy: pluginWorkspaceVfsNodeTypeAccessPolicy,
      path: parsed.path,
    });
    if (!resolved.ok) {
      return { state: 'missing', locator: parsed.locator, issue_code: 'target_missing' };
    }
    if (resolved.node.type === 'folder' || resolved.node.type === 'system_file') {
      return {
        state: 'unavailable',
        locator: parsed.locator,
        issue_code: 'workspace_target_not_openable',
      };
    }
    return {
      state: 'ready',
      kind: 'workspace',
      locator: parsed.locator,
      project_id: projectId,
      document_id: resolved.node.id,
      node_type: resolved.node.type,
      title: resolved.node.display_name?.trim() || resolved.node.name,
      parent_id: resolved.node.parent_id,
    };
  }

  /** 只读文件头。主体损坏的位图在这里仍算能显示，读取时才会被拒绝，页面再退回文件链接。 */
  async function describeImage(
    file: Awaited<ReturnType<typeof inspectNodePhysicalRegularFile>>,
  ): Promise<ConversationFileImage | null> {
    if (file.byteLength > CONVERSATION_IMAGE_MAX_BYTES) return null;
    const revision = `${file.modifiedAtMs}-${file.byteLength}`;
    const header = await inspectImageFileHeader({
      filePath: file.resolvedPath,
      maxImagePixels: input.maxImagePixels,
    });
    if (header) {
      return {
        width: header.displayWidth,
        height: header.displayHeight,
        revision,
      };
    }
    // SVG 没有可以只读几十字节的文件头，得读完整个文件；先看扩展名，免得每个文档、表格链接都被读一遍。
    if (path.extname(file.fileName).toLowerCase() !== '.svg') return null;
    const svg = await inspectSvgDocument(await readFile(file.resolvedPath));
    if (!svg) return null;
    const scaled = scaleConversationSvgImageSize(svg);
    return { width: scaled.width, height: scaled.height, revision };
  }

  /** 读取对话目录里的原始图片字节；位置、符号链接、越界、普通文件与字节上限与位图共用同一套检查。 */
  async function readConversationImageFileBytes(root: string, locator: string): Promise<Buffer | null> {
    const absolutePath = resolveConversationFilePath(root, locator);
    if (!absolutePath) return null;
    try {
      const file = await inspectNodePhysicalRegularFile({
        absolutePath,
        scope: { kind: 'conversation', rootPath: root },
      });
      if (file.byteLength > CONVERSATION_IMAGE_MAX_BYTES) return null;
      return await readFile(file.resolvedPath);
    } catch (error: unknown) {
      if (error instanceof PhysicalFileReadError) return null;
      throw error;
    }
  }

  async function resolvePhysical(
    request: ConversationFileLinkResolveRequest,
    parsed: Extract<ParsedFileLocator, { kind: 'conversation' | 'file' }>,
  ): Promise<ConversationFileLinkResolution> {
    try {
      return await withPhysicalTarget<ConversationFileLinkResolution>({
        parsed,
        conversationId: request.conversation_id,
        admission: input.conversationWorkDirectoryAdmission,
        use: async target => {
          const file = await inspectNodePhysicalRegularFile(target);
          return parsed.kind === 'file'
            ? { state: 'ready', kind: 'file', locator: parsed.locator, file_name: file.fileName }
            : {
                state: 'ready',
                kind: 'conversation',
                locator: parsed.locator,
                file_name: file.fileName,
                image: await describeImage(file),
              };
        },
      });
    } catch (error: unknown) {
      return projectPhysicalIssue(parsed.locator, error);
    }
  }

  const runtime: ConversationFileLinkRuntimePort = {
    async resolve(request) {
      const parsed = parseFileLocator(request.locator);
      const resolution = parsed.kind === 'workspace'
        ? await resolveWorkspace(request, parsed)
        : await resolvePhysical(request, parsed);
      return ConversationFileLinkResolutionSchema.parse(resolution);
    },
    async reveal(request, revealFile) {
      const parsed = parseFileLocator(request.locator);
      if (parsed.kind === 'workspace') {
        throw new Error('[CONVERSATION_FILE_LINK_REVEAL_KIND_INVALID] Workspace 文件必须在应用内打开。');
      }
      await withPhysicalTarget({
        parsed,
        conversationId: request.conversation_id,
        admission: input.conversationWorkDirectoryAdmission,
        use: async target => {
          const inspected = await inspectNodePhysicalRegularFile(target);
          // conversation admission 必须覆盖 shell 调用，不能在释放删除 barrier 后再使用路径。
          await revealFile(inspected.resolvedPath);
        },
      });
    },
    async readImage(request) {
      return await input.conversationWorkDirectoryAdmission.withAdmission(
        { conversationId: request.conversation_id },
        async directory => {
          const content = await readConversationImageFileBytes(directory.absolutePath, request.locator);
          if (!content) return null;
          const svg = await inspectSvgDocument(content);
          if (svg) return { mediaType: 'image/svg+xml', bytes: content };
          try {
            const inspected = await inspectImageBytes({ bytes: content, maxImagePixels: input.maxImagePixels });
            return { mediaType: inspected.mediaType, bytes: content };
          } catch (error: unknown) {
            if (error instanceof ImageInspectionError) return null;
            throw error;
          }
        },
      );
    },
  };
  return Object.freeze(runtime);
}
