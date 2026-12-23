import type { AgentIconId } from '@app/schemas/agent-icons';
import type { AgentIconGlyph } from '../definitions/agentIconGlyphs';

export type AgentIconGlyphMap = Readonly<Record<AgentIconId, AgentIconGlyph>>;

let cachedGlyphs: AgentIconGlyphMap | null = null;
let loadingPromise: Promise<AgentIconGlyphMap> | null = null;

/** 同步读取已加载的内置图标图形表；首次加载完成前返回 null。 */
export function getLoadedAgentIconGlyphs(): AgentIconGlyphMap | null {
  return cachedGlyphs;
}

/**
 * 按需加载内置图标图形表，避免 100+ 图形进入首屏 bundle；
 * 加载成功后常驻内存，后续渲染直接同步命中。
 */
export function loadAgentIconGlyphs(): Promise<AgentIconGlyphMap> {
  if (cachedGlyphs) return Promise.resolve(cachedGlyphs);
  if (!loadingPromise) {
    loadingPromise = import('../definitions/agentIconGlyphs')
      .then((module) => {
        cachedGlyphs = module.AGENT_ICON_GLYPHS;
        return cachedGlyphs;
      })
      .finally(() => {
        loadingPromise = null;
      });
  }
  return loadingPromise;
}
