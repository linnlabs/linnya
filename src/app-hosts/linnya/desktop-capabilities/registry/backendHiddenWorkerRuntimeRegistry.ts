import type { BackendHiddenWorkerRuntimePort } from '../definitions/backendHiddenWorkerRuntimePort';
import { createDesktopCapabilityRegistry } from './createDesktopCapabilityRegistry';

export const {
  install: installBackendHiddenWorkerRuntimePort,
  get: getBackendHiddenWorkerRuntimePort,
  clearForTesting: clearBackendHiddenWorkerRuntimePortForTesting,
} = createDesktopCapabilityRegistry<BackendHiddenWorkerRuntimePort>('Backend hidden worker runtime');
