import { slidesToolManifest as declaration } from './definitions/slidesToolManifest';
import type { BaseTool } from '@plugin/backend/toolRuntime';
import { PptDirectionTool } from './tools/PptDirectionTool';
import { PptPlanTool } from './tools/PptPlanTool';
import { PptInspectTool } from './tools/PptInspectTool';
import { PptExportTool } from './tools/PptExportTool';

export type SlidesBackendToolClass = new () => BaseTool;

export const slidesBackendToolClasses = [PptDirectionTool, PptPlanTool, PptInspectTool, PptExportTool] as const;

export const slidesToolNames = declaration.allNames;

export const slidesToolManifest = {
  ...declaration,
  classes: slidesBackendToolClasses,
} as const;

export function createSlidesBackendToolClasses(): readonly SlidesBackendToolClass[] {
  return slidesBackendToolClasses;
}
