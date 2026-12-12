import { describe, expect, it } from 'vitest';
import {
  createInitialLayoutState,
  openConversationInMainPaneState,
  openConversationInRightPaneState,
  openDocumentInRightPaneState,
  openDocumentState,
  openEmptyFilesWorkspaceState,
  replaceDocumentInMainPaneState,
} from './layoutStateTransitions';
import { computeWorkspacePaneGeometryFromLayoutState } from './workspacePaneGeometry';
import {
  resolveConversationNavigationPlan,
  resolveDocumentNavigationPlan,
} from './workspacePaneNavigationPlan';

// 舞台宽度 = 窗口宽 - 左栏占位。两栏最小宽度合计 840（对话 360 + 文档 480）。
const WIDE_STAGE_WIDTH = 1280 - 260;
// 980 宽窗口、左栏 260 展开：舞台只有 720，右栏放不下。
const NARROW_STAGE_WIDTH = 980 - 260;

describe('workspacePaneNavigationPlan', () => {
  it('puts documents in the right pane when conversation is in the main pane for the same scope', () => {
    const state = createInitialLayoutState();

    expect(resolveDocumentNavigationPlan(state, true, WIDE_STAGE_WIDTH)).toEqual({
      placement: 'right-pane',
      closeSecondaryPane: false,
    });
  });

  it('switches the main document without touching the conversation pane for the same scope', () => {
    const documentMain = openDocumentState(createInitialLayoutState(), {
      type: 'editor',
      id: 'doc-1',
      projectId: 'project-1',
    });
    const state = openConversationInRightPaneState(documentMain);

    expect(resolveDocumentNavigationPlan(state, true, WIDE_STAGE_WIDTH)).toEqual({
      placement: 'main-pane',
      closeSecondaryPane: false,
    });
  });

  it('switches the main conversation without touching the document pane for the same scope', () => {
    const state = openDocumentInRightPaneState(createInitialLayoutState(), {
      type: 'editor',
      id: 'doc-1',
      projectId: 'project-1',
    });

    expect(resolveConversationNavigationPlan(state, true, WIDE_STAGE_WIDTH)).toEqual({
      placement: 'main-pane',
      closeSecondaryPane: false,
    });
  });

  it('puts conversations in the right pane when a document is in the main pane for the same scope', () => {
    const state = openDocumentState(createInitialLayoutState(), {
      type: 'editor',
      id: 'doc-1',
      projectId: 'project-1',
    });

    expect(resolveConversationNavigationPlan(state, true, WIDE_STAGE_WIDTH)).toEqual({
      placement: 'right-pane',
      closeSecondaryPane: false,
    });
  });

  it('文件空态在中间时，对话仍打开到右侧而不是替换空态', () => {
    const documentMain = openDocumentState(createInitialLayoutState(), {
      type: 'editor',
      id: 'doc-1',
      projectId: 'project-1',
    });
    const emptyMain = openEmptyFilesWorkspaceState(documentMain);

    expect(resolveConversationNavigationPlan(emptyMain, true, WIDE_STAGE_WIDTH)).toEqual({
      placement: 'right-pane',
      closeSecondaryPane: false,
    });
  });

  it('窄窗口对话在主栏时，点开的文档进主栏、对话退到右栏，而不是落进放不下的右栏', () => {
    const plan = resolveDocumentNavigationPlan(createInitialLayoutState(), true, NARROW_STAGE_WIDTH);
    expect(plan).toEqual({ placement: 'main-pane', closeSecondaryPane: false });

    const next = replaceDocumentInMainPaneState(createInitialLayoutState(), {
      type: 'editor',
      id: 'doc-1',
      projectId: 'project-1',
    });
    expect(next.layoutMode).toBe('editor-centric');
    expect(next.activeDocument?.id).toBe('doc-1');
    // 对话留在右栏：窄窗口下不占位，文档拿到整个舞台；窗口变宽后对话自动出现。
    expect(next.conversationPane.visible).toBe(true);
    expect(computeWorkspacePaneGeometryFromLayoutState(next, NARROW_STAGE_WIDTH)).toMatchObject({
      canOccupyRightPane: false,
      rightPaneOccupiedWidth: 0,
    });
    expect(computeWorkspacePaneGeometryFromLayoutState(next, WIDE_STAGE_WIDTH).rightPaneOccupiedWidth)
      .toBeGreaterThan(0);
  });

  it('两栏刚好放得下时仍按原规则放进右栏', () => {
    expect(resolveDocumentNavigationPlan(createInitialLayoutState(), true, 840)).toEqual({
      placement: 'right-pane',
      closeSecondaryPane: false,
    });
    expect(resolveDocumentNavigationPlan(createInitialLayoutState(), true, 839).placement).toBe('main-pane');
  });

  it('窄窗口文档在主栏时，点开的对话进主栏、文档退到右栏', () => {
    const documentMain = openDocumentState(createInitialLayoutState(), {
      type: 'editor',
      id: 'doc-1',
      projectId: 'project-1',
    });

    const plan = resolveConversationNavigationPlan(documentMain, true, NARROW_STAGE_WIDTH);
    expect(plan).toEqual({ placement: 'main-pane', closeSecondaryPane: false });

    const next = openConversationInMainPaneState(documentMain, { secondaryPane: 'preserve-document' });
    expect(next.layoutMode).toBe('chat-centric');
    expect(next.activeDocument?.id).toBe('doc-1');
    expect(next.documentPane).toMatchObject({ visible: true, placement: 'right-pane' });
    expect(computeWorkspacePaneGeometryFromLayoutState(next, NARROW_STAGE_WIDTH).rightPaneOccupiedWidth).toBe(0);
    expect(computeWorkspacePaneGeometryFromLayoutState(next, WIDE_STAGE_WIDTH).rightPaneOccupiedWidth)
      .toBeGreaterThan(0);
  });

  it('closes the secondary pane when crossing workspace scope', () => {
    const state = openDocumentInRightPaneState(createInitialLayoutState(), {
      type: 'editor',
      id: 'doc-1',
      projectId: 'project-1',
    });

    expect(resolveConversationNavigationPlan(state, false, WIDE_STAGE_WIDTH)).toEqual({
      placement: 'main-pane',
      closeSecondaryPane: true,
    });
    expect(resolveDocumentNavigationPlan(state, false, WIDE_STAGE_WIDTH)).toEqual({
      placement: 'main-pane',
      closeSecondaryPane: true,
    });
  });
});
