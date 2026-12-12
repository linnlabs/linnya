/** 每次创建独立的项目和回执空间，使插件测试可并行运行。 */
export { createSemanticRecordTestRuntime } from './__tests__/inMemorySemanticRecords.ts';
export type { SemanticRecordTestRuntimeOptions } from './__tests__/inMemorySemanticRecords.ts';
