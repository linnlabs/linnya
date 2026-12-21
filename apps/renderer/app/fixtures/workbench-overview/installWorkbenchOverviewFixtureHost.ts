import {
  DocumentPreviewRequestSchema,
  DocumentReferencePresentationRequestSchema,
  type DocumentPreviewResult,
  type DocumentReferencePresentation,
} from '@app/schemas';
import {
  WorkbenchActivityQuerySchema,
  WorkbenchActivityTotalsQuerySchema,
  WorkbenchHandledQuerySchema,
  WorkbenchProjectStatusInputSchema,
  WorkbenchQuestionAnswerSchema,
  WorkbenchTaskReviewSchema,
  type WorkbenchNeed,
  type WorkbenchSummary,
} from '@app/schemas/workbench';
import { WorkbenchBatchReplySchema, type WorkbenchBatch } from '@app/schemas/workbench-batch';
import { workbenchActivitySample, workbenchActivityTotalsSample } from '@/domains/workbench/testing/workbenchActivitySamples';
import { workbenchBatchSample } from '@/domains/workbench/testing/workbenchBatchSamples';
import { workbenchHandledSample } from '@/domains/workbench/testing/workbenchHandledSamples';
import { workbenchScenarios } from '@/domains/workbench/testing/workbenchScenarios';

const SCENARIOS = [
  'busy', 'allHandled', 'partial', 'tasksOff', 'empty', 'quiet', 'noTable', 'longText', 'thirtyNeeds', 'twentyFiveProjects',
  'fortyRows', 'truncated',
] as const;
export type WorkbenchFixtureScenarioName = typeof SCENARIOS[number];

const FIXTURE_API_PORT = 43129;
const FIXTURE_API_TOKEN = 'workbench-overview-fixture-token';
const FIXTURE_NOW = Date.now();
let pendingBatch: WorkbenchBatch | null = null;

/** 模拟 Agent 请求一次处理多件；界面收到变化信号后读到这份清单。 */
export function requestFixtureBatch(): void {
  pendingBatch = workbenchBatchSample(FIXTURE_NOW);
  notifyChanged();
}

interface FixturePreviewDoc {
  readonly title: string;
  readonly nodeType: string;
  readonly markdown?: string;
  readonly summary: string;
  readonly svgCover?: string;
}

function encodeSvgDataUri(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

const SLIDES_COVER_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
  <rect width="640" height="400" fill="#18202c"/>
  <rect x="44" y="48" width="96" height="6" rx="3" fill="#6387ff"/>
  <text x="44" y="114" fill="#f3f5f8" font-family="system-ui, sans-serif" font-size="34" font-weight="600">2026 新版发布会流程</text>
  <text x="44" y="156" fill="#9fb0c8" font-family="system-ui, sans-serif" font-size="18">主旨演讲 · 现场演示 · 客户案例 · 问答</text>
  <rect x="44" y="210" width="164" height="120" rx="8" fill="#232f42"/>
  <rect x="232" y="210" width="164" height="120" rx="8" fill="#232f42"/>
  <rect x="420" y="210" width="176" height="120" rx="8" fill="#232f42"/>
  <text x="64" y="252" fill="#e5ebf4" font-family="system-ui, sans-serif" font-size="16" font-weight="600">14:00 开场</text>
  <text x="64" y="282" fill="#9fb0c8" font-family="system-ui, sans-serif" font-size="14">产品路线回顾</text>
  <text x="252" y="252" fill="#e5ebf4" font-family="system-ui, sans-serif" font-size="16" font-weight="600">14:35 演示</text>
  <text x="252" y="282" fill="#9fb0c8" font-family="system-ui, sans-serif" font-size="14">跨项目总览实测</text>
  <text x="440" y="252" fill="#e5ebf4" font-family="system-ui, sans-serif" font-size="16" font-weight="600">15:15 签约</text>
  <text x="440" y="282" fill="#9fb0c8" font-family="system-ui, sans-serif" font-size="14">首批标杆客户</text>
</svg>`.trim();

const FIXTURE_DOCS: Readonly<Record<string, FixturePreviewDoc>> = {
  'document-1': {
    title: '竞品免费额度对比.md',
    nodeType: 'document',
    summary: '已核对 8 家竞品官网的免费额度、席位上限与导出限制。',
    markdown: [
      '# 竞品免费额度对比',
      '',
      '本表汇总 8 家竞品截至本周的公开价格页，其中 2 家已下调团队协作免费席位。',
      '',
      '- **Linear**：个人无限文档，团队免费 2 个项目',
      '- **Notion**：单人无限块，协作空间限 1000 块',
      '- **Coda**：文档大小不限，自动化每月 50 次',
    ].join('\n'),
  },
  'document-2': {
    title: '发布会流程（第二稿）.slides',
    nodeType: 'slides',
    summary: '新版发布会主议程与现场演示排期（第二稿）。',
    svgCover: SLIDES_COVER_SVG,
  },
  'document-3': {
    title: '访谈记录汇总.md',
    nodeType: 'document',
    summary: '首轮 12 位客户负责人访谈要点与高频痛点整理。',
    markdown: [
      '# 首轮客户访谈记录汇总',
      '',
      '共访谈 12 位研发与交付负责人，最关注跨项目延期预警与交付物就地验收。',
      '',
      '- 9 位提到不希望离开总览页逐个点进项目找待办',
      '- 7 位希望直接看到文档开头正文而不是只看文件名',
    ].join('\n'),
  },
  'document-portal-spec': {
    title: '打印与导出报表规范.md',
    nodeType: 'document',
    summary: 'A4 横向分页、表头重复与窄屏导出样式验收规范。',
    markdown: [
      '# 打印与导出报表规范',
      '',
      '统一客户门户月度账单与明细报表的分页断行行为，避免跨页截断数据行。',
      '',
      '- 页边距统一 12mm，长表格自动重复表头',
      '- 数值列启用等宽对齐，金额列禁止换行',
    ].join('\n'),
  },
  'document-4': {
    title: '户用储能渠道调研.md',
    nodeType: 'document',
    summary: '欧洲与澳洲户用储能经销渠道装机量与毛利核对。',
    markdown: [
      '# 户用储能渠道调研',
      '',
      '德国与意大利安装商库存周期已回落至 6 周，两家调研机构口径相差 18%，正在复核海关样本。',
      '',
      '- 高压并网逆变器需求同比增长 24%',
      '- 区域经销返点比例趋于稳定',
    ].join('\n'),
  },
  'document-5': {
    title: '第七篇初稿.md',
    nodeType: 'document',
    summary: '专栏第七篇开头重写稿：从信息密度看管理首页设计。',
    markdown: [
      '# 第七篇：为什么管理首页常常沦为仪表盘',
      '',
      '打开一个跨项目总览时，负责人最先问的不是数字总计，而是哪件事今天必须拍板。',
      '',
      '把待办按动作归类、把项目压缩成一句真话，比铺满彩色卡片更省时间。',
    ].join('\n'),
  },
  'document-status': {
    title: '项目现状.md',
    nodeType: 'document',
    summary: '发布定在 11 月底，素材与定价页为当前重点。',
    markdown: [
      '# 新版发布现状',
      '',
      '发布定在 11 月底，目前按计划推进。场地确认晚于计划 5 天，周五前须敲定备选方案。',
    ].join('\n'),
  },
};

const listeners = new Set<(stepOnly: boolean) => void>();
let activeScenario: WorkbenchFixtureScenarioName = 'busy';
let activeSummary: WorkbenchSummary = workbenchScenarios.busy(FIXTURE_NOW);

function notifyChanged(): void {
  for (const listener of listeners) {
    listener(false);
  }
}

/** 决策、问卷和验收共用同一次变更，确保切到下一件后页签总数与清单一致。 */
export function completeFixtureNeed(matches: (need: WorkbenchNeed, projectId: string) => boolean): void {
  const projects = activeSummary.projects.map(project => ({
    ...project,
    needs: project.needs.filter(need => !matches(need, project.project_id)),
  }));
  activeSummary = {
    ...activeSummary,
    projects,
    needs_user_count: projects.reduce((sum, project) => sum + project.needs.length, 0),
  };
}

export function loadFixtureScenario(name: WorkbenchFixtureScenarioName): WorkbenchSummary {
  activeScenario = name;
  const sample = name === 'fortyRows' || name === 'truncated' ? 'busy' : name;
  activeSummary = workbenchScenarios[sample](FIXTURE_NOW);
  notifyChanged();
  return activeSummary;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function buildDocumentReference(documentId: string): DocumentReferencePresentation {
  const doc = FIXTURE_DOCS[documentId];
  if (!doc) {
    return {
      documentId,
      status: 'available',
      title: documentId,
      nodeType: 'document',
      path: `workspace:/${documentId}.md`,
    };
  }
  return {
    documentId,
    status: 'available',
    title: doc.title,
    nodeType: doc.nodeType,
    path: `workspace:/${doc.title}`,
  };
}

export function buildDocumentPreview(documentId: string): DocumentPreviewResult {
  const doc = FIXTURE_DOCS[documentId];
  if (!doc) {
    return {
      documentId,
      title: `阶段交付件 ${documentId}`,
      nodeType: 'document',
      status: 'ready',
      content: {
        revisionKey: `rev-${documentId}`,
        summary: '本阶段交付文档已整理完成，可点击打开查看正文与修订记录。',
        detail: {
          format: 'markdown',
          text: `# 阶段交付说明\n\n已整理本阶段的关键产出与后续排期，供负责人核对确认。`,
        },
      },
    };
  }
  if (doc.svgCover) {
    return {
      documentId,
      title: doc.title,
      nodeType: doc.nodeType,
      status: 'ready',
      content: {
        revisionKey: `rev-${documentId}`,
        summary: doc.summary,
        overview: 'thumbnail',
        image: {
          dataUri: encodeSvgDataUri(doc.svgCover),
          widthPx: 640,
          heightPx: 400,
        },
      },
    };
  }
  return {
    documentId,
    title: doc.title,
    nodeType: doc.nodeType,
    status: 'ready',
    content: {
      revisionKey: `rev-${documentId}`,
      summary: doc.summary,
      detail: {
        format: 'markdown',
        text: doc.markdown ?? doc.summary,
      },
    },
  };
}

async function fixtureFetch(
  fallbackFetch: typeof globalThis.fetch,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const rawUrl = input instanceof Request ? input.url : input.toString();
  const url = new URL(rawUrl, window.location.href);
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();

  if (!url.pathname.startsWith('/api/v1/workbench')) {
    return fallbackFetch(input, init);
  }

  if (url.pathname === '/api/v1/workbench/summary' && method === 'GET') {
    return jsonResponse(activeSummary);
  }

  if (url.pathname === '/api/v1/workbench/activity' && method === 'GET') {
    const query = WorkbenchActivityQuerySchema.parse(Object.fromEntries(url.searchParams));
    return jsonResponse(workbenchActivitySample(activeSummary, query, activeScenario, FIXTURE_NOW));
  }

  if (url.pathname === '/api/v1/workbench/activity/totals' && method === 'GET') {
    const query = WorkbenchActivityTotalsQuerySchema.parse(Object.fromEntries(url.searchParams));
    return jsonResponse(workbenchActivityTotalsSample(activeSummary, query, activeScenario, FIXTURE_NOW));
  }

  if (url.pathname === '/api/v1/workbench/handled' && method === 'GET') {
    const { before } = WorkbenchHandledQuerySchema.parse(Object.fromEntries(url.searchParams));
    return jsonResponse(workbenchHandledSample(activeSummary, before ?? null, activeScenario, FIXTURE_NOW));
  }

  const statusMatch = /^\/api\/v1\/workbench\/projects\/([^/]+)\/status$/.exec(url.pathname);
  if (statusMatch) {
    const projectId = decodeURIComponent(statusMatch[1] ?? '');
    if (method === 'PUT') {
      const body = WorkbenchProjectStatusInputSchema.parse(JSON.parse(String(init?.body ?? '{}')));
      activeSummary = {
        ...activeSummary,
        projects: activeSummary.projects.map(project => (
          project.project_id === projectId
            ? {
                ...project,
                status: {
                  ...body,
                  updated_at: FIXTURE_NOW,
                  updated_by: 'user',
                  conversation_id: null,
                },
              }
            : project
        )),
      };
      return new Response(null, { status: 204 });
    }
    if (method === 'DELETE') {
      activeSummary = {
        ...activeSummary,
        projects: activeSummary.projects.map(project => (
          project.project_id === projectId ? { ...project, status: null } : project
        )),
      };
      return new Response(null, { status: 204 });
    }
  }

  const questionGetMatch = /^\/api\/v1\/workbench\/questions\/([^/]+)$/.exec(url.pathname);
  if (questionGetMatch && method === 'GET') {
    const runId = decodeURIComponent(questionGetMatch[1] ?? 'run-interview');
    return jsonResponse(workbenchScenarios.questionDetail(runId));
  }

  const questionAnswerMatch = /^\/api\/v1\/workbench\/questions\/([^/]+)\/answer$/.exec(url.pathname);
  if (questionAnswerMatch && method === 'POST') {
    const runId = decodeURIComponent(questionAnswerMatch[1] ?? '');
    WorkbenchQuestionAnswerSchema.parse(JSON.parse(String(init?.body ?? '{}')));
    completeFixtureNeed(need => need.kind === 'question' && need.run_id === runId);
    return new Response(null, { status: 204 });
  }

  if (url.pathname === '/api/v1/workbench/batch') return jsonResponse({ batch: pendingBatch });
  if (/^\/api\/v1\/workbench\/batch\/[^/]+\/reply$/.test(url.pathname) && method === 'POST') {
    const { item_ids: kept } = WorkbenchBatchReplySchema.parse(JSON.parse(String(init?.body ?? '{}')));
    pendingBatch = null;
    return jsonResponse({ results: (kept ?? []).map(id => ({ id, outcome: 'done' })) });
  }

  if (url.pathname === '/api/v1/workbench/tasks/review' && method === 'POST') {
    const body = WorkbenchTaskReviewSchema.parse(JSON.parse(String(init?.body ?? '{}')));
    completeFixtureNeed((need, projectId) => projectId === body.project_id
      && need.kind === 'task' && need.record_id === body.record_id);
    return new Response(null, { status: 204 });
  }

  const progressMatch = /^\/api\/v1\/workbench\/projects\/([^/]+)\/progress-document$/.exec(url.pathname);
  if (progressMatch) {
    return new Response(null, { status: 204 });
  }

  return jsonResponse({ code: 'workbench.not_found' }, 404);
}

/**
 * 开发态总览夹具宿主：在没有新后端路由时使用正式 workbenchScenarios 与真实 document-preview 表面做界面验收。
 */
export function installWorkbenchOverviewFixtureHost(): void {
  const initialScenario = new URLSearchParams(window.location.search).get('scenario');
  loadFixtureScenario(SCENARIOS.find(name => name === initialScenario) ?? 'busy');

  const originalFetch = globalThis.fetch.bind(globalThis);
  const originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI');
  const canReplaceElectronApi = !originalElectronApiDescriptor || originalElectronApiDescriptor.configurable;

  if (canReplaceElectronApi) {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        onApiPortSet: () => () => undefined,
        syncWindowThemePreference: () => undefined,
        markWindowFirstPaintReady: () => undefined,
        on: (channel: string, listener: (payload: unknown) => void) => {
          if (channel === 'workbench-changed') {
            const wrapped = (stepOnly: boolean) => listener(stepOnly);
            listeners.add(wrapped);
            return () => listeners.delete(wrapped);
          }
          return () => undefined;
        },
        invoke: async (channel: string) => {
          if (channel === 'api:get-port') {
            return { port: FIXTURE_API_PORT, token: FIXTURE_API_TOKEN };
          }
          return { success: true };
        },
        'document-preview:read': async (raw: unknown) => {
          const request = DocumentPreviewRequestSchema.parse(raw);
          return buildDocumentPreview(request.documentId);
        },
        'document-preview:read-image': async () => null,
        'document-references:resolve': async (raw: unknown) => {
          const request = DocumentReferencePresentationRequestSchema.parse(raw);
          return buildDocumentReference(request.documentId);
        },
        'document-references:search': async () => Object.entries(FIXTURE_DOCS).map(([documentId, doc]) => ({
          documentId,
          title: doc.title,
          nodeType: doc.nodeType,
          path: `workspace:/${doc.title}`,
        })),
      },
    });
  }

  globalThis.fetch = (input, init) => fixtureFetch(originalFetch, input, init);

  window.addEventListener('pagehide', () => {
    globalThis.fetch = originalFetch;
    listeners.clear();
    if (canReplaceElectronApi) {
      if (originalElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor);
      } else {
        Reflect.deleteProperty(window, 'electronAPI');
      }
    }
  }, { once: true });
}
