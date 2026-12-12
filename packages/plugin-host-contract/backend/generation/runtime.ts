/** Host 装配与离线合同夹具共用这份进程内执行器，插件 SDK 只发布提交入口。 */
export { createGenerationRuntime } from './orchestration/createGenerationRuntime.ts';
export type { GenerationScope, GenerationSummary } from './orchestration/createGenerationRuntime.ts';
export type { GenerationExecution, GenerationExecutionResult, GenerationWork } from './definitions/generationWork.ts';
