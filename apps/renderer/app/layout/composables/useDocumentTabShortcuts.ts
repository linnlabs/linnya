import { onBeforeUnmount, onMounted } from 'vue';
import { isModalOverlayOpen } from '@linnya/renderer-ui';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useWorkspaceReturnStore } from '@/app/layout/store/workspaceReturnStore';
import type { DocumentTabShortcutSurface } from '@/app/layout/definitions/documentTabShortcut';
import { decideDocumentTabShortcut } from '@/app/layout/functions/documentTabShortcut';
import { closeDocumentTabIds, cycleDocumentTab, reopenClosedDocumentTab } from '@/app/layout/orchestration/documentTabs';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { isMacPlatform } from '@/shared/utils/platform';

/**
 * 标签快捷键。由常驻的 Header 监听而不是标签栏：整页上标签栏不显示，
 * 没人接住的 ⌘W 会落到 Electron 默认菜单，关掉整个窗口。
 */
export function useDocumentTabShortcuts(): void {
  const layoutStore = useLayoutStore();
  const returnStore = useWorkspaceReturnStore();
  const isMac = isMacPlatform();

  function readSurface(): DocumentTabShortcutSurface {
    if (layoutStore.state.scene.kind !== 'workspace') return 'full-page';
    return layoutStore.state.activeDocument ? 'document' : 'conversation';
  }

  /** 整页上的标签快捷键作用于离开前所在项目，与返回按钮指向同一个工作区。 */
  function readProjectId(surface: DocumentTabShortcutSurface): string | null {
    if (surface !== 'full-page') return layoutStore.state.activeDocument?.projectId ?? null;
    const scope = returnStore.point?.scope;
    return scope?.kind === 'project' ? scope.projectId : null;
  }

  function handleKeydown(event: KeyboardEvent): void {
    const surface = readSurface();
    const decision = decideDocumentTabShortcut({
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      isMac,
      modalOpen: isModalOverlayOpen(),
      surface,
    });
    if (decision.kind === 'pass') return;
    event.preventDefault();
    if (decision.kind === 'swallow') return;

    const { shortcut } = decision;
    if (shortcut.kind === 'return') {
      void getWorkspaceNavigationPort().returnToWorkspace();
      return;
    }
    const projectId = readProjectId(surface);
    if (!projectId) return;
    if (shortcut.kind === 'cycle') void cycleDocumentTab(projectId, shortcut.offset);
    else if (shortcut.kind === 'reopen') void reopenClosedDocumentTab(projectId);
    else if (layoutStore.state.activeDocument) void closeDocumentTabIds(projectId, [layoutStore.state.activeDocument.id]);
  }

  onMounted(() => window.addEventListener('keydown', handleKeydown));
  onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown));
}
