import type { DesktopRasterPdfDocumentPort } from '../definitions/desktopRasterPdfDocumentPort';
import { createDesktopCapabilityRegistry } from './createDesktopCapabilityRegistry';

export const {
  install: installDesktopRasterPdfDocumentPort,
  get: getDesktopRasterPdfDocumentPort,
  clearForTesting: clearDesktopRasterPdfDocumentPortForTesting,
} = createDesktopCapabilityRegistry<DesktopRasterPdfDocumentPort>('Desktop raster PDF');
