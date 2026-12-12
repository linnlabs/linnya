import { fetchOllamaModels } from '@shared/services/aiService/index.js';
import { isOllamaModelFetchError } from '@shared/services/aiService/ollamaModelFetchError';

import { OllamaModelDiscoveryError } from '../definitions/ollamaModelDiscoveryError';
import type { OllamaModelDiscoveryPort } from '../definitions/ollamaModelRegistrationGateway';

export function createOllamaModelDiscoveryPort(): OllamaModelDiscoveryPort {
  return {
    async listModels(serviceUrl, signal): Promise<readonly string[]> {
      try {
        return await fetchOllamaModels(serviceUrl, signal);
      } catch (error) {
        if (!isOllamaModelFetchError(error)) throw error;
        throw new OllamaModelDiscoveryError({
          code: error.code,
          target: error.target,
          statusCode: error.statusCode,
        });
      }
    },
  };
}
