// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import * as api from '@shared/services/localApiClient';
import { afterEach, expect, vi } from 'vitest';
import { defineGenerationAvailabilityContract } from '@linnya/plugin-host-contract/renderer/__tests__/generationAvailabilityContract';
import { installRendererModelConfigurationPort, readGenerationAvailability } from '@plugin/renderer/modelConfiguration';
import { httpModelCatalogGateway } from '@/domains/model-configuration/features/model-catalog/infrastructure/httpModelCatalogGateway';
import type { ModelCatalogItem } from '@/domains/model-configuration';
import { createRendererModelConfigurationPort } from './createRendererModelConfigurationPort';

const text: ModelCatalogItem = {
  id: 'sample-text', catalog_source: 'user', capabilities: ['chat'], inference_route: {
    api_surface: 'openai_chat_completions', capability_id: 'ai-sdk:openai-compatible', endpoint_id: 'sample',
    endpoint_model_id: 'sample-text', base_url: 'https://example.invalid', auth_profile: 'bearer',
    context_window_tokens: 1024, max_output_tokens: 512, input_support: { user_image: false, tool_result_image: false },
    usage: { response_usage: 'provider_reported_optional' }, continuation: { tool_replay: 'optional' },
  },
};
const image: ModelCatalogItem = {
  id: 'sample-image', catalog_source: 'user', capabilities: ['image_generation'], image_generation_route: {
    api_surface: 'openai_images_generations', capability_id: 'ai-sdk:openai-compatible-image-generation', endpoint_id: 'sample',
    endpoint_model_id: 'sample-image', base_url: 'https://example.invalid', auth_profile: 'bearer', response_format: 'b64_json', max_images_per_call: 1,
  },
};
afterEach(() => vi.restoreAllMocks());
defineGenerationAvailabilityContract('Renderer Host', () => {
  setActivePinia(createPinia());
  const gateway = vi.spyOn(httpModelCatalogGateway, 'load');
  installRendererModelConfigurationPort(createRendererModelConfigurationPort());
  vi.spyOn(api, 'getApiBaseUrl').mockResolvedValue('http://localhost');
  const request = vi.spyOn(api, 'apiFetch');
  return { read: readGenerationAvailability, configure(state) {
    if (!state) { gateway.mockRejectedValue(new Error('private configuration detail')); return; }
    gateway.mockResolvedValue({ models: [...(state.text ? [text] : []), ...(state.image ? [image] : [])] });
    request.mockImplementation(async input => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/api/v1/models/generation-availability');
      expect(url.searchParams.get('text')).toBe(state.text ? text.id : null);
      expect(url.searchParams.get('image')).toBe(state.image ? image.id : null);
      return Response.json(state);
    });
  } };
});
