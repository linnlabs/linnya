/**
 * @file src/app-hosts/linnya/agent-registry/internals/index.ts
 *
 * @description
 * 后端内部任务聚合出口。一次性文字生成由 one_shot 按用途登记。
 *
 * 约束：
 * - 内部任务的 prompt + modelPolicy 必须在各自同目录 `index.ts` 里写清楚；
 * - 业务调用点尽量只 import 本目录的聚合出口或具体任务目录出口，避免直接引用 prompt.ts。
 */

// ⚠️ 显式指向 index：兼容 Node16/NodeNext 模块解析（避免目录导入无法解析）
export * as ingestion from './ingestion/index';
export * as transcription from './transcription/index';

