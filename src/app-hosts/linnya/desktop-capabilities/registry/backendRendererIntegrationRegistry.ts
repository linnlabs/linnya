import type { BackendRendererIntegrationPort } from '../definitions/backendRendererIntegrationPort';
import { createDesktopCapabilityRegistry } from './createDesktopCapabilityRegistry';

export const {
  install: installBackendRendererIntegrationPort,
  get: getBackendRendererIntegrationPort,
  clearForTesting: clearBackendRendererIntegrationPortForTesting,
} = createDesktopCapabilityRegistry<BackendRendererIntegrationPort>('Backend renderer integration');
