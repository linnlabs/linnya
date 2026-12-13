/**
 * @file apps/renderer/shared/ipc/blockHistoryGateway.ts
 * @description 块级版本历史 IPC 网关
 *
 * 提供前端调用块版本历史相关 IPC 的类型安全接口
 */

import type { OperationResult } from './workspaceGateway';
import { z } from 'zod';
import { createPreloadOperationClient } from './createIpcClient';

// ==================== 类型定义 ====================

/** 版本来源类型 */
/** 创建版本的参数 */
export interface CreateBlockVersionParams {
  documentNodeId: string;
  targetBlockId: string;
  blockType: string;
  contentJson: string;
  originType: BlockVersionOriginType;
  originMetadata?: BlockVersionMetadata;
}

// ==================== Gateway 接口 ====================

export interface IBlockHistoryGateway {
  /** 获取块的版本列表 */
  listVersions(args: {
    documentNodeId: string;
    targetBlockId: string;
  }): Promise<OperationResult<BlockVersion[]>>;

  /** 获取单个版本详情 */
  getVersion(args: { versionId: string }): Promise<OperationResult<BlockVersion>>;

  /** 创建新版本 */
  createVersion(params: CreateBlockVersionParams): Promise<OperationResult<BlockVersion>>;

  /** 恢复到指定版本 */
  restoreVersion(args: {
    documentNodeId: string;
    targetBlockId: string;
    sourceVersionId: string;
  }): Promise<OperationResult<BlockVersion>>;

  /** 获取块的最新版本 */
  getLatestVersion(args: {
    documentNodeId: string;
    targetBlockId: string;
  }): Promise<OperationResult<BlockVersion | null>>;

  /** 获取块的版本数量 */
  getVersionCount(args: {
    documentNodeId: string;
    targetBlockId: string;
  }): Promise<OperationResult<number>>;

  /** 删除指定版本 */
  deleteVersion(args: {
    versionId: string;
  }): Promise<OperationResult<void>>;
}

const version = z.looseObject({
  id: z.string(),
  document_node_id: z.string(),
  target_block_id: z.string(),
  block_type: z.string(),
  version_number: z.number(),
  content_json: z.string(),
  origin_type: z.enum(['manual', 'ai', 'restore']),
  origin_metadata: z.string().nullable(),
  created_at: z.number(),
});
export type BlockVersion = z.infer<z.ZodObject<typeof version.shape>>;
export type BlockVersionOriginType = BlockVersion['origin_type'];

// 在块历史运行时首次装配时才绑定 Preload，导入编排或注入独立 store 不需要 Electron 环境。
export function createBlockHistoryGateway(): IBlockHistoryGateway {
  const operation = createPreloadOperationClient('BlockHistoryGateway', 'block-history');
  return {
    listVersions: operation('list-versions', z.array(version)),
    getVersion: operation('get-version', version),
    createVersion: operation('create-version', version),
    restoreVersion: operation('restore-version', version),
    getLatestVersion: operation('get-latest-version', version.nullable()),
    getVersionCount: operation('get-version-count', z.number()),
    deleteVersion: operation('delete-version', z.void().optional()),
  };
}

const versionMetadata = z.looseObject({
  modelId: z.string().optional(),
  prompt: z.string().optional(),
  diffStats: z.looseObject({ insertCount: z.number(), deleteCount: z.number() }).optional(),
  restoredFromVersionId: z.string().optional(),
});

export type BlockVersionMetadata = z.infer<z.ZodObject<typeof versionMetadata.shape>>;

/**
 * 解析版本元数据
 */
export function parseBlockVersionMetadata(version: BlockVersion): BlockVersionMetadata | null {
  if (!version.origin_metadata) {
    return null;
  }
  try {
    return versionMetadata.parse(JSON.parse(version.origin_metadata));
  } catch {
    return null;
  }
}

