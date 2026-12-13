export interface RendererPluginEntry {
  readonly pluginId: string;
  readonly version: string;
  readonly rendererUiRange: string;
  readonly entryUrl: string;
  readonly cssUrls: readonly string[];
  readonly localFileLinksAdmission?: string;
  readonly applicationSurfaceSlot?: 'knowledge-base';
  readonly requestedApplicationSurfaceSlot?: 'knowledge-base';
  readonly sourceKind?: string;
  readonly pluginDir?: string;
  readonly entryPath?: string;
}
