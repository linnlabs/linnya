/**
 * @file types.ts
 * @description 编辑器核心类型定义
 */

/**
 * 扩展依赖接口
 * 使用通用类型，避免直接依赖其他模块的具体实现
 */
export interface ExtensionDependencies {
  findReplaceStore: unknown
}
