import { isRecord } from '@linnya/foundation';
import type { RendererPluginContribution } from '../types';

export function isRendererPluginContribution(value: unknown): value is RendererPluginContribution {
  if (!isRecord(value) || !isRecord(value.meta)) {
    return false;
  }
  return typeof value.meta.id === 'string' &&
    typeof value.meta.name === 'string' &&
    typeof value.meta.version === 'string' &&
    typeof value.meta.description === 'string' &&
    typeof value.meta.developer === 'string' &&
    (
      value.stylesheets === undefined ||
      (
        Array.isArray(value.stylesheets) &&
        value.stylesheets.every((item) => typeof item === 'string')
      )
    );
}

export function readRendererPluginContribution(moduleExports: unknown): RendererPluginContribution | null {
  if (!isRecord(moduleExports)) {
    return null;
  }

  const candidate = moduleExports.rendererPlugin ?? moduleExports.default;
  return isRendererPluginContribution(candidate) ? candidate : null;
}
