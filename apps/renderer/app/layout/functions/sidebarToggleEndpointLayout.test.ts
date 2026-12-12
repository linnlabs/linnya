import { describe, expect, it } from 'vitest';
import type { ActiveDocument, LayoutState } from '../definitions/layoutState';
import {
  createInitialLayoutState,
  openBypassViewState,
  openDocumentInRightPaneState,
  openDocumentState,
  setPreferredRightPaneWidthState,
  toggleWorkspaceRightPaneVisibilityState,
} from './layoutStateTransitions';
import {
  computeEndpointSurfaceOffset,
  computeEndpointSurfaceWidth,
  resolveSidebarToggleBodyLayout,
} from './sidebarToggleEndpointLayout';

const markdown: ActiveDocument = { type: 'editor', id: 'doc-1', projectId: 'project-1' };
const canvas: ActiveDocument = { type: 'canvas', id: 'canvas-1', projectId: 'project-1' };

/** 1400px 窗口、260px 侧栏，点按钮收起侧栏。 */
function closeSidebar(layoutState: LayoutState, viewportWidth = 1400) {
  return resolveSidebarToggleBodyLayout({ layoutState, viewportWidth, fromSidebarWidth: 260, toSidebarWidth: 0 });
}

describe('点按钮收放侧栏时正文的布局方式', () => {
  it('长 Markdown 在主栏、右侧对话宽度不变：正文走端点布局，收起和展开都一样', () => {
    const state = openDocumentState(createInitialLayoutState(), markdown);
    expect(closeSidebar(state)).toBe('endpoint');
    expect(resolveSidebarToggleBodyLayout({
      layoutState: state, viewportWidth: 1400, fromSidebarWidth: 0, toSidebarWidth: 260,
    })).toBe('endpoint');
  });

  it('Markdown 独占主栏（右栏收起）也走端点布局', () => {
    const state = toggleWorkspaceRightPaneVisibilityState(openDocumentState(createInitialLayoutState(), markdown));
    expect(state.conversationPane.visible).toBe(false);
    expect(closeSidebar(state)).toBe('endpoint');
  });

  it('画布、Slides 等其它文档类型和对话主栏保持逐帧实时布局', () => {
    expect(closeSidebar(openDocumentState(createInitialLayoutState(), canvas))).toBe('live');
    // 对话在主栏、Markdown 在右栏：右栏宽度不变，主栏是对话列表，不在这次改动范围里。
    expect(closeSidebar(openDocumentInRightPaneState(createInitialLayoutState(), markdown))).toBe('live');
  });

  it('不在工作台场景（知识库、插件页等整页视图）时保持实时布局', () => {
    const state = openBypassViewState(openDocumentState(createInitialLayoutState(), markdown), { type: 'knowledge-base' });
    expect(closeSidebar(state)).toBe('live');
  });

  it('窄窗口里右栏偏好宽度被主栏最小宽度压住时，收放会让右栏一起变宽，保持实时布局', () => {
    // 1000px 窗口：侧栏展开时只剩 740，主栏最少 480，右栏最多 260（低于对话最小 360，暂不占位）；
    // 收起后有 1000，右栏能放下 520。右栏从无到有，它的内容也要逐帧重排。
    const state = setPreferredRightPaneWidthState(openDocumentState(createInitialLayoutState(), markdown), 520);
    expect(closeSidebar(state, 1000)).toBe('live');
    // 同样的偏好宽度在宽窗口里两端都放得下，右栏不变，仍走端点布局。
    expect(closeSidebar(state, 1600)).toBe('endpoint');
  });
});

describe('端点布局的正文宽度与补偿位移', () => {
  it('终态宽度 = 主体当前宽度 + 侧栏还要让出的宽度', () => {
    // 收起：主栏 660px，侧栏 260 → 0，正文直接按 920px 排版。
    expect(computeEndpointSurfaceWidth({ paneBodyWidth: 660, contentAreaLeft: 260, toSidebarWidth: 0 })).toBe(920);
    // 展开：主栏 920px，侧栏 0 → 260。
    expect(computeEndpointSurfaceWidth({ paneBodyWidth: 920, contentAreaLeft: 0, toSidebarWidth: 260 })).toBe(660);
  });

  it('收起到一半又展开：按半路的实际宽度推回原来的终态，并取整避免收尾时再换一次行', () => {
    // margin 过渡走到 79.4px 时主栏 840.6px 宽；反向的终点仍是展开态的 660px。
    expect(computeEndpointSurfaceWidth({ paneBodyWidth: 840.6, contentAreaLeft: 79.4, toSidebarWidth: 260 })).toBe(660);
    expect(computeEndpointSurfaceWidth({ paneBodyWidth: 840.61, contentAreaLeft: 79.41, toSidebarWidth: 260 })).toBe(660);
  });

  it('补偿位移让阅读列左缘停在收放前看到的位置', () => {
    // 收起：阅读列原本在 300px；按终态排版后落到 363px（主栏左缘还在 260，阅读列在 920px 宽的正文里偏左 103）。
    expect(computeEndpointSurfaceOffset({ anchorVisibleLeft: 300, anchorLayoutLeft: 363 })).toBe(-63);
    // 展开：阅读列原本在 103px；按 660px 终态排版后落到 40px。
    expect(computeEndpointSurfaceOffset({ anchorVisibleLeft: 103, anchorLayoutLeft: 40 })).toBe(63);
  });
});
