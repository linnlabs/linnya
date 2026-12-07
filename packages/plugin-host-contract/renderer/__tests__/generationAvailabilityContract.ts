import type { GenerationReadinessFacts } from '@app/schemas';
import { expect, it } from 'vitest';
import type { readGenerationAvailability } from '../modelConfiguration.ts';

interface GenerationAvailabilityFixture {
  read: typeof readGenerationAvailability;
  configure(value: GenerationReadinessFacts | null): void;
}
export function defineGenerationAvailabilityContract(name: string, arrange: () => GenerationAvailabilityFixture | Promise<GenerationAvailabilityFixture>) {
  it(`${name} · 提交前独立判断两种用途，配置变化和目录读取失败都有可展示的结果`, async () => {
    const port = await arrange();
    port.configure({ text: true, image: false });
    expect(await port.read()).toEqual({ text: { available: true }, image: {
      available: false, reason: 'image_generation.model_not_configured', messageKey: 'plugins.generation.imageNotConfigured',
    } });
    for (const shape of ['size', 'aspect_ratio'] as const) {
      port.configure({ text: false, image: { shape } });
      expect(await port.read()).toEqual({ image: { available: true, shape }, text: {
        available: false, reason: 'text_generation.model_not_configured', messageKey: 'plugins.generation.textNotConfigured',
      } });
    }
    port.configure({ text: 'credential_missing', image: 'route_missing' });
    expect(await port.read()).toEqual({
      text: { available: false, reason: 'credential_missing', messageKey: 'plugins.generation.credentialMissing' },
      image: { available: false, reason: 'route_missing', messageKey: 'plugins.generation.routeMissing' },
    });
    port.configure(null);
    const unavailable = { available: false, reason: 'generation.catalog_unavailable', messageKey: 'plugins.generation.catalogUnavailable' };
    expect(await port.read()).toEqual({ text: unavailable, image: unavailable });
  });
}
