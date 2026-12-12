import type { BackendTextMeasurementRuntimeDependencies } from '../definitions/backendTextMeasurementRuntimeDependencies';
import { createDesktopCapabilityRegistry } from './createDesktopCapabilityRegistry';

export const {
  install: installBackendTextMeasurementRuntimeDependencies,
  get: getBackendTextMeasurementRuntimeDependencies,
  clearForTesting: clearBackendTextMeasurementRuntimeDependenciesForTesting,
} = createDesktopCapabilityRegistry<BackendTextMeasurementRuntimeDependencies>('Backend text measurement runtime');
