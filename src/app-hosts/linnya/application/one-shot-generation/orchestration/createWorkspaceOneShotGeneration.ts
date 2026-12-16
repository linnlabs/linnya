import type Database from 'better-sqlite3';
import type { CanonicalInferencePort } from '@linnlabs/linnkit/ports';
import { modelCatalog } from 'src/domains/model-catalog';
import { createDefaultHostInferencePort, createTextGenerationPort } from '../../../adapters/inference';
import { createOneShotUsageRecorder } from '../../../adapters/token-accounting';
import { createOneShotGeneration } from './createOneShotGeneration';

export function createWorkspaceOneShotGeneration(
  db: Database.Database,
  inferencePort: CanonicalInferencePort | null = createDefaultHostInferencePort(),
) {
  return createOneShotGeneration({
    text: inferencePort && createTextGenerationPort({ inferencePort }),
    getModelReasoning: modelId => modelCatalog.getModel(modelId)?.reasoning,
    record: createOneShotUsageRecorder(db),
  });
}
