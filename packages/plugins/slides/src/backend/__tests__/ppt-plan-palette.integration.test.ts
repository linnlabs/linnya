// @vitest-environment jsdom

import Database from 'better-sqlite3';
import { createPinia } from 'pinia';
import { createApp, h, nextTick, shallowRef, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLocalizationRegistryForTest, registerMessageCatalogs } from '@app/localization';
import { ConversationTerminalToolInteractionSchema, type ConversationTerminalToolInteraction } from '@app/schemas';
import type { ColorPalette } from '@app/schemas/color-palette';
import { encodeRngId, paletteCombination } from '@linnya/color-core/palette';
import { suggestColorPalettes } from '@plugin/backend/colorPalette';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { Logger } from '@plugin/backend/workspaceRuntime';
import {
  clearRendererInteractiveToolPortForTest,
  registerRendererInteractiveToolPort,
} from '@plugin/renderer/interactiveTool';
import { createPptPlanData, type PptPlanLookArgs } from '@plugin/slides/shared/pptPlanToolContract';
import { getColorPaletteSchemaProviders } from 'src/domains/color-palette';
import { SLIDES_TOOL_CARD_MESSAGE_CATALOG } from '../../renderer/tool-cards/definitions/slidesToolCardMessageCatalog';
import { projectSlidesPlanPresentation } from '../../renderer/tool-cards/functions/projectSlidesToolPresentation';
import PptPlanApprovalCard from '../../renderer/tool-cards/presentation/PptPlanApprovalCard.vue';
import { registerSlidesIpcHandlers } from '../ipc/registerSlidesIpcHandlers';

function workspace() {
  const db = new Database(':memory:');
  for (const provider of getColorPaletteSchemaProviders()) {
    for (const sql of provider.getSchema()) db.exec(sql);
  }
  return db;
}

async function suggest(db: Database.Database, seed: number) {
  const result = await suggestColorPalettes(db, {
    seedColors: ['#4e7a68', '#9a7440'], count: 1, rng: encodeRngId(seed),
  });
  if (result.status !== 'ok') throw new Error(result.message);
  const [palette] = result.suggestion.palettes;
  if (!palette) throw new Error('配色建议没有返回候选');
  return palette;
}

function lookFor(palette: ColorPalette): PptPlanLookArgs {
  return {
    presentation: 'workspace:/季度复盘.slides',
    paletteId: palette.id,
    palette: { backgrounds: [palette.bg, palette.surface], ink: palette.ink, accents: palette.accent },
    fonts: ['DengXian'],
  };
}

function planCard(look: PptPlanLookArgs, interaction?: ConversationTerminalToolInteraction) {
  const args = {
    title: '季度复盘',
    visualDirection: { concept: '克制', composition: '留白', signature: '大数字' },
    look,
    pages: [{ title: '封面', content: '季度收入' }],
  };
  return {
    uiKey: 'ppt_plan', status: 'success', phase: 'complete',
    ...projectSlidesPlanPresentation({
      sourceToolName: 'ppt_plan', uiKey: 'ppt_plan', toolCallId: 'plan-call',
      args, result: { data: interaction ? interaction.response : createPptPlanData(args) },
      status: 'success', phase: 'complete', interaction,
    }),
  } as const;
}

describe('计划卡批准配色', () => {
  let db: Database.Database;
  const apps: App[] = [];
  const invoke = vi.fn<(plugin: string, channel: string, payload: unknown) => Promise<unknown>>();

  beforeEach(() => {
    db = workspace();
    clearLocalizationRegistryForTest();
    registerMessageCatalogs(SLIDES_TOOL_CARD_MESSAGE_CATALOG);
    // 只替代跨进程传输，保留插件客户端、正式注册器、命令校验和工作区配色门面。
    const handlers = new Map<string, BackendPluginIpcHandler>();
    registerSlidesIpcHandlers({ getServices: () => ({ databaseService: { getDb: () => db } }) },
      (plugin, channel, handler) => handlers.set(plugin + '/' + channel, handler));
    invoke.mockClear().mockImplementation(async (plugin, channel, payload) => {
      const handler = handlers.get(plugin + '/' + channel);
      if (!handler) throw new Error('计划卡请求了未注册的 IPC');
      return handler({}, payload);
    });
    vi.stubGlobal('electronAPI', { 'plugin:invoke': invoke });
  });

  afterEach(() => {
    for (const app of apps.splice(0)) app.unmount();
    clearRendererInteractiveToolPortForTest();
    clearLocalizationRegistryForTest();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    db.close();
  });

  function mount(look: PptPlanLookArgs, initial?: ConversationTerminalToolInteraction) {
    const presentation = shallowRef(planCard(look, initial));
    const host = document.createElement('div');
    registerRendererInteractiveToolPort({
      async concludeInteractiveToolInteraction({ interactionResponse }) {
        presentation.value = planCard(look, ConversationTerminalToolInteractionSchema.parse(interactionResponse));
      },
    });
    const app = createApp(() => h(PptPlanApprovalCard, { presentation: presentation.value, messageId: 'plan-message' }));
    app.use(createPinia());
    app.mount(host);
    apps.push(app);
    return host;
  }

  async function click(host: HTMLElement, label: string) {
    const button = Array.from(host.querySelectorAll('button')).find(item => item.textContent?.trim() === label);
    if (!button || button.disabled) throw new Error('无法点击' + label);
    button.click();
    await nextTick();
  }

  function uses() {
    return db.prepare('SELECT palette_id FROM color_palette_uses ORDER BY seq').pluck().all();
  }

  it('批准后写入当前工作区，下次同样的建议会对选用过的组合降权', async () => {
    const selected = await suggest(db, 0);
    // 复现已发出的编号会沿用当时的历史，故用独立空库作对照，两边都首次发出下一组编号。
    const control = workspace();
    try {
      const baseline = await suggest(control, 36);
      expect(paletteCombination(baseline)).toEqual(paletteCombination(selected));
      const host = mount(lookFor(selected));
      expect(uses()).toEqual([]);
      await click(host, '批准并继续');
      expect(host.textContent).toContain('已批准');
      expect(uses()).toEqual([selected.id]);
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(paletteCombination(await suggest(db, 36))).not.toEqual(paletteCombination(selected));
    } finally {
      control.close();
    }
  });

  it('换色提交修改时不记，Agent 重新提案并获批后只记新配色', async () => {
    const current = lookFor(await suggest(db, 0));
    const chosen = lookFor(await suggest(db, 1));
    const host = mount({
      ...current, alternatives: [{ ...chosen.palette, id: chosen.paletteId }],
    });
    const alternative = host.querySelectorAll<HTMLButtonElement>('.ppt-plan-look__palette-option')[1];
    alternative.click();
    await nextTick();
    await click(host, '提交修改');
    expect(host.textContent).toContain('已提交修改');
    expect(invoke).not.toHaveBeenCalled();
    expect(uses()).toEqual([]);

    await click(mount(chosen), '批准并继续');
    expect(uses()).toEqual([chosen.paletteId]);
  });

  it('提交结束但没有收到批准回执时不记选用', async () => {
    const host = mount(lookFor(await suggest(db, 0)));
    registerRendererInteractiveToolPort({ concludeInteractiveToolInteraction: async () => {} });
    await click(host, '批准并继续');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('手写或过期编号只记日志，批准仍正常完成', async () => {
    const log = vi.spyOn(Logger.prototype, 'warn');
    const host = mount({ ...lookFor(await suggest(db, 0)), paletteId: 'plgone-3' });
    await click(host, '批准并继续');
    expect(host.textContent).toContain('已批准');
    expect(log).toHaveBeenCalledWith('slides.plan.palette_not_found', { paletteId: 'plgone-3' });
    await expect(invoke.mock.results[0]?.value).resolves.toEqual({ success: true, data: false });
    expect(uses()).toEqual([]);
  });

  it('历史批准卡重新挂载不重复记录', async () => {
    mount(lookFor(await suggest(db, 0)), { status: 'approved' });
    await nextTick();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('批准没有编号的计划不发请求', async () => {
    await click(mount({ ...lookFor(await suggest(db, 0)), paletteId: undefined }), '批准并继续');
    expect(invoke).not.toHaveBeenCalled();
  });
});
