import type { GenerationFailure, GenerationImageItem, GenerationItemStatus, GenerationOutput, GenerationTextItem } from '../../pluginGeneration';

export type GenerationWork =
  | { kind: 'image'; item: GenerationImageItem }
  | { kind: 'text'; item: GenerationTextItem; instructions?: string };

export type GenerationExecutionResult = { output: GenerationOutput } | { failure: GenerationFailure };
export type GenerationExecution = (projectId: string, work: GenerationWork, modelId: string, signal: AbortSignal) => Promise<GenerationExecutionResult>;
export interface GenerationJob {
  work: GenerationWork;
  status: GenerationItemStatus;
  controller?: AbortController;
  writing?: boolean;
  output?: GenerationOutput;
}
