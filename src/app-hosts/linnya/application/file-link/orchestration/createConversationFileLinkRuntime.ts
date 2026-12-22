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
  readConversationImageBytes,
  withPhysicalTarget,
  type PhysicalFileReaderPort,
} from 'src/app-hosts/linnya/application/file-read';
import {
  ImageInspectionError,
  inspectImageBytes,
  inspectImageFileHeader,
} from 'src/shared/media/image-inspection';
import { resolveWorkspaceVfsNode } from 'src/features/workspace/vfs/orchestration/resolveWorkspaceVfsNode';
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

export function createConversationFileLinkRuntime(input: {
  readonly db: Database.Database;
  readonly conversationWorkDirectoryAdmission: ConversationWorkDirectoryAdmissionPort;
  readonly physicalFileReader: PhysicalFileReaderPort;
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

  /** 只读文件头。主体损坏的图片在这里仍算能显示，读取时才会被拒绝，页面再退回文件链接。 */
  async function describeImage(
    file: Awaited<ReturnType<typeof inspectNodePhysicalRegularFile>>,
  ): Promise<ConversationFileImage | null> {
    if (file.byteLength > CONVERSATION_IMAGE_MAX_BYTES) return null;
    const header = await inspectImageFileHeader({
      filePath: file.resolvedPath,
      maxImagePixels: input.maxImagePixels,
    });
    return header && {
      width: header.displayWidth,
      height: header.displayHeight,
      revision: `${file.modifiedAtMs}-${file.byteLength}`,
    };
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

  function useFile<T>(request: ConversationFileLinkRevealRequest, use: (absolutePath: string, fileName: string) => T | Promise<T>) {
    const parsed = parseFileLocator(request.locator);
    if (parsed.kind === 'workspace') throw new Error('Workspace 文件必须在应用内打开。');
    return withPhysicalTarget({
      parsed,
      conversationId: request.conversation_id,
      admission: input.conversationWorkDirectoryAdmission,
      use: async target => {
        const inspected = await inspectNodePhysicalRegularFile(target);
        // 准入覆盖系统调用。原名和真实路径一起给 Desktop 判定扩展名，防止链接把执行文件伪装成普通文档。
        return use(inspected.resolvedPath, inspected.fileName);
      },
    });
  }

  const runtime: ConversationFileLinkRuntimePort = {
    async resolve(request) {
      const parsed = parseFileLocator(request.locator);
      const resolution = parsed.kind === 'workspace'
        ? await resolveWorkspace(request, parsed)
        : await resolvePhysical(request, parsed);
      return ConversationFileLinkResolutionSchema.parse(resolution);
    },
    open: useFile,
    reveal: (request, revealFile) => useFile(request, absolutePath => revealFile(absolutePath)),
    async readImage(request) {
      const bytes = await input.conversationWorkDirectoryAdmission.withAdmission(
        { conversationId: request.conversation_id },
        directory => readConversationImageBytes(
          input.physicalFileReader,
          directory.absolutePath,
          request.locator,
        ),
      );
      if (!bytes) return null;
      const content = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      try {
        const inspected = await inspectImageBytes({ bytes: content, maxImagePixels: input.maxImagePixels });
        return { mediaType: inspected.mediaType, bytes: content };
      } catch (error: unknown) {
        if (error instanceof ImageInspectionError) return null;
        throw error;
      }
    },
  };
  return Object.freeze(runtime);
}
