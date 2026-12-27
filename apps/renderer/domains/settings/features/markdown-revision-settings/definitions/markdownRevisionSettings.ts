import type { MarkdownRevisionSettings } from '@app/schemas';

export type RevisionSettingsLoadState = 'idle' | 'loading' | 'ready' | 'unavailable';
export type RevisionSettingsSaveState = 'idle' | 'saving' | 'failed';

export interface MarkdownRevisionSettingsGateway {
  read(): Promise<MarkdownRevisionSettings>;
  update(settings: MarkdownRevisionSettings): Promise<MarkdownRevisionSettings>;
}
