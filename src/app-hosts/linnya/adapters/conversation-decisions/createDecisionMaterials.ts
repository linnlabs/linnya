import { inspectDecisionFile, pinDecisionFile } from './decisionFile';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { formatConversationFileLocator } from '@app/schemas/file-locator';
import type { DecisionImageRef, DecisionMaterial, DecisionMaterialState } from '@app/schemas/conversation-decisions';
import { ConversationDirectoryError } from 'src/domains/conversation-files';
import { isPathInsideRoot } from 'src/shared/filesystem/managedPath';
import { readDocumentSourceKey } from 'src/plugin-sdk/backend/documentHistory';
import { getDocumentTypeBackendHook } from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { readPersistedWorkspaceVfsNode } from 'src/features/workspace/vfs';
import type { DecisionImageContent, DecisionMaterialReader } from '../../application/conversation-decisions';
import type { ConversationWorkDirectoryAdmissionPort } from '../../application/conversation-lifecycle';
import { PhysicalFileReadError, resolveConversationFilePath, type PhysicalFileReaderPort } from '../../application/file-read';
import { adaptDocumentTypeBackendDatabase } from '../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { resolveWorkspaceHistoryDocument } from '../document-history/resolveWorkspaceHistoryDocument';

/** 与 read_file 同一套位置检查：不越界、符号链接不指出目录、按文件签名认图片。读不到都按没有处理。 */
async function readImageFile(reader: PhysicalFileReaderPort, root: string, absolutePath: string): Promise<DecisionImageContent | null> {
  try {
    const physical = await reader.readFile({ absolutePath, scope: { kind: 'conversation', rootPath: root } });
    if (physical.kind !== 'image_source') return null;
    return { bytes: new Uint8Array(await readFile(physical.resolvedPath)), mediaType: physical.detectedMediaType };
  } catch (error) {
    if (error instanceof PhysicalFileReadError) return null;
    throw error;
  }
}

function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function observe(version: string | null, original: string | null) {
  const state: DecisionMaterialState = version === null ? 'missing' : version === original ? 'current' : 'changed';
  return { state, version };
}

export function createDecisionMaterialReader(input: {
  readonly db: Database.Database;
  readonly admission: ConversationWorkDirectoryAdmissionPort;
  readonly fileReader: PhysicalFileReaderPort;
}): DecisionMaterialReader {
  async function readImage(conversationId: string, image: DecisionImageRef): Promise<DecisionImageContent | null> {
    try {
      return await input.admission.withAdmission({ conversationId }, directory => {
        const absolutePath = resolveConversationFilePath(directory.absolutePath, image.path);
        return absolutePath ? readImageFile(input.fileReader, directory.absolutePath, absolutePath) : null;
      });
    } catch (error) {
      // 工作目录正在清理时图片已经不可用，按材料缺失显示；其余目录故障照常上报。
      if (error instanceof ConversationDirectoryError && error.code === 'work_directory_cleanup_in_progress') return null;
      throw error;
    }
  }

  async function inspectImage(conversationId: string, image: DecisionImageRef) {
    const content = await readImage(conversationId, image);
    return observe(content && digest(content.bytes), image.sha256);
  }

  function inspectDocument(projectId: string | null, material: Extract<DecisionMaterial, { kind: 'document' }>) {
    const node = readPersistedWorkspaceVfsNode(input.db, material.node_id);
    if (!node || projectId === null || node.project_id !== projectId) return observe(null, material.version);
    // 不提供版本的文档只能跟踪节点是否还在原项目。
    if (material.version === null) return { state: 'current', version: null } as const;
    return observe(readDocumentSourceKey(adaptDocumentTypeBackendDatabase(input.db), projectId, material.node_id), material.version);
  }

  return {
    async inspect(decision) {
      const observations = await Promise.all(decision.proposal.materials.map(async material => {
        switch (material.kind) {
          case 'file': return observe(await inspectDecisionFile(input.admission, decision.conversationId, material.locator), material.sha256);
          case 'document': return inspectDocument(decision.projectId, material);
          case 'image': return inspectImage(decision.conversationId, material.image);
        }
      }));
      // 连续改写两次仍显示“已变化”。确认绑定卡号和每份原件的当前版本，不能只看提示状态。
      const revision = createHash('sha256').update(JSON.stringify([decision.id, observations])).digest('hex');
      return { states: observations.map(item => item.state), revision };
    },
    async readImage(conversationId, image) {
      const content = await readImage(conversationId, image);
      return content && digest(content.bytes) === image.sha256 ? content : null;
    },
  };
}

/**
 * 提卡时把引用固定下来：图片和文件记内容摘要，文档记节点身份和当时的正文版本。
 * `conversationRoot` 是命令桥已准入的目录，这里不再排队准入。返回 null 表示读不到。
 */
export function createDecisionMaterialPinner(input: {
  readonly db: Database.Database;
  readonly fileReader: PhysicalFileReaderPort;
}) {
  return {
    file: pinDecisionFile,
    async image(conversationRoot: string, reference: string): Promise<DecisionImageRef | null> {
      const absolutePath = resolveConversationFilePath(conversationRoot, reference);
      // 正文会原样展示，只接受可由该对话定位的图片，越界地址在触盘前拒绝。
      if (!absolutePath || path.isAbsolute(reference) || !isPathInsideRoot(conversationRoot, absolutePath)) return null;
      const content = await readImageFile(input.fileReader, conversationRoot, absolutePath);
      if (!content) return null;
      const relative = path.relative(conversationRoot, absolutePath).split(path.sep).join('/');
      return { path: formatConversationFileLocator(relative), sha256: digest(content.bytes) };
    },
    async document(projectId: string, documentPath: string) {
      const document = await resolveWorkspaceHistoryDocument(input.db, projectId, documentPath);
      if (!document) return null;
      // 容纳记录的文档（例如任务表）会随工作不断更新，提卡后几乎总是变过。
      // 固定它的版本只会每次都让用户重看，真正要核对的预览和说明稿反而被淹没。
      const holdsRecords = getDocumentTypeBackendHook(document.docType)?.readRecordTagIds !== undefined;
      return {
        node_id: document.id,
        path: document.documentPath,
        version: holdsRecords ? null
          : readDocumentSourceKey(adaptDocumentTypeBackendDatabase(input.db), projectId, document.id),
      };
    },
  };
}

export type DecisionMaterialPinner = ReturnType<typeof createDecisionMaterialPinner>;
