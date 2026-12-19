import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { formatConversationFileLocator } from '@app/schemas/file-locator';
import type { DecisionImageRef, DecisionMaterial, DecisionMaterialState } from '@app/schemas/conversation-decisions';
import { ConversationDirectoryError } from 'src/domains/conversation-files';
import { readDocumentSourceKey } from 'src/plugin-sdk/backend/documentHistory';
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

  async function imageState(conversationId: string, image: DecisionImageRef): Promise<DecisionMaterialState> {
    const content = await readImage(conversationId, image);
    if (!content) return 'missing';
    return digest(content.bytes) === image.sha256 ? 'current' : 'changed';
  }

  function documentState(projectId: string | null, material: Extract<DecisionMaterial, { kind: 'document' }>): DecisionMaterialState {
    const node = readPersistedWorkspaceVfsNode(input.db, material.node_id);
    if (!node || projectId === null || node.project_id !== projectId) return 'missing';
    if (material.version === null) return 'current';
    const version = readDocumentSourceKey(adaptDocumentTypeBackendDatabase(input.db), projectId, material.node_id);
    if (version === null) return 'missing';
    return version === material.version ? 'current' : 'changed';
  }

  return {
    inspect: (decision, materials) => Promise.all(materials.map(async material => {
      switch (material.kind) {
        case 'document': return documentState(decision.projectId, material);
        case 'image': return imageState(decision.conversationId, material.image);
        case 'comparison': {
          const states = await Promise.all([material.before, material.after].map(image => imageState(decision.conversationId, image)));
          return states.find(state => state === 'missing') ?? states.find(state => state === 'changed') ?? 'current';
        }
      }
    })),
    async readImage(conversationId, image) {
      const content = await readImage(conversationId, image);
      return content && digest(content.bytes) === image.sha256 ? content : null;
    },
  };
}

/**
 * 提卡时把引用固定下来：图片记内容摘要，文档记节点身份和当时的正文版本。
 * `conversationRoot` 是命令桥已准入的目录，这里不再排队准入。返回 null 表示读不到。
 */
export function createDecisionMaterialPinner(input: {
  readonly db: Database.Database;
  readonly fileReader: PhysicalFileReaderPort;
}) {
  return {
    async image(conversationRoot: string, reference: string): Promise<DecisionImageRef | null> {
      const absolutePath = resolveConversationFilePath(conversationRoot, reference);
      const content = absolutePath && await readImageFile(input.fileReader, conversationRoot, absolutePath);
      if (!absolutePath || !content) return null;
      // 卡片只留对话内的地址，命令里写了本机绝对路径也在这里换掉。
      const relative = path.relative(conversationRoot, absolutePath).split(path.sep).join('/');
      return { path: formatConversationFileLocator(relative), sha256: digest(content.bytes) };
    },
    async document(projectId: string, documentPath: string) {
      const document = await resolveWorkspaceHistoryDocument(input.db, projectId, documentPath);
      return document && {
        node_id: document.id,
        path: document.documentPath,
        version: readDocumentSourceKey(adaptDocumentTypeBackendDatabase(input.db), projectId, document.id),
      };
    },
  };
}

export type DecisionMaterialPinner = ReturnType<typeof createDecisionMaterialPinner>;
