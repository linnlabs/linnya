import { inject } from 'vue';
import { WORKBENCH_PRESENTATION_KEY, type WorkbenchPresentation } from '../definitions/workbenchPresentation';

export function useWorkbenchPresentation(): WorkbenchPresentation {
  const presentation = inject(WORKBENCH_PRESENTATION_KEY);
  if (!presentation) throw new Error('工作台必须由页面提供 Agent 与工具的说法');
  return presentation;
}
