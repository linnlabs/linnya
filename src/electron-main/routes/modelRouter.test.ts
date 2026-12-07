import { createServer, type Server } from 'node:http';
import express from 'express';
import { afterEach } from 'vitest';
import { GenerationReadinessFactsSchema, type GenerationReadinessFacts } from '@app/schemas';
import { createModelRouter } from './modelRouter';
import type { ModelConfig } from 'src/domains/model-catalog';
import { defineGenerationAvailabilityContract } from '@linnya/plugin-host-contract/renderer/__tests__/generationAvailabilityContract';
import { generationAvailability } from '@linnya/plugin-host-contract/renderer/generation/availability';
import { createGenerationReadinessReader } from 'src/app-hosts/linnya/application/plugin-generation/orchestration/readGenerationReadiness';

const base = { description: '', catalog_source: 'account', ui_visibility: [],
  credential_reference: { kind: 'provider_account', account_id: 'sample-account' },
} as const;
const text: ModelConfig = { ...base, id: 'text', model_name: 'text', display_name: 'Text', capabilities: ['chat'], ui_visibility: ['chat'], inference_route: {
  api_surface: 'openai_responses', capability_id: 'ai-sdk:openai-responses', endpoint_id: 'sample', endpoint_model_id: 'text',
  base_url: 'https://example.invalid', auth_profile: 'bearer', input_support: { user_image: true, tool_result_image: false },
  usage: { response_usage: 'provider_reported_optional' }, continuation: { tool_replay: 'optional' }, context_window_tokens: 1024, max_output_tokens: 512,
} };
const image: ModelConfig = { ...base, id: 'image', model_name: 'image', display_name: 'Image', capabilities: ['image_generation'], ui_visibility: ['image_generation'], image_generation_route: {
  api_surface: 'openai_images_generations', capability_id: 'ai-sdk:openai-compatible-image-generation', endpoint_id: 'sample', endpoint_model_id: 'image',
  base_url: 'https://example.invalid', auth_profile: 'bearer', response_format: 'b64_json', max_images_per_call: 1,
} };

let server: Server;
afterEach(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

defineGenerationAvailabilityContract('App Host HTTP', async () => {
  let configured: GenerationReadinessFacts | null = null;
  const reader = createGenerationReadinessReader({
    getModel(id) {
      if (id === 'text') return configured?.text ? text : undefined;
      if (!configured?.image) return undefined;
      return { ...image,
        image_generation_route: configured.image === 'route_missing' ? undefined : image.image_generation_route,
        image_generation: typeof configured.image === 'object' && configured.image.shape === 'aspect_ratio'
          ? { allowed_aspect_ratios: ['16:9'] } : { allowed_sizes: ['1024x1024'] },
      };
    },
    getInferenceEndpoints: () => [], hasCredential: () => false,
  }, { hasCredential: () => configured?.text !== 'credential_missing' });
  const app = express();
  app.use('/api/v1/models', createModelRouter({ async remove() { throw new Error('只读场景'); } }, ids => {
    if (!configured) throw new Error('private configuration detail');
    return reader(ids);
  }));
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试服务未监听');
  return {
    configure(next) { configured = next; },
    async read() {
      const reply = await fetch(`http://127.0.0.1:${address.port}/api/v1/models/generation-availability?text=text&image=image`);
      return generationAvailability(reply.ok ? GenerationReadinessFactsSchema.parse(await reply.json()) : null);
    },
  };
});
