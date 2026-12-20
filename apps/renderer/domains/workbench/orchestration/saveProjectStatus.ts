import type { WorkbenchProjectStatusInput } from '@app/schemas/workbench';
import { clearProjectStatus, setProjectStatus } from '../adapters/workbenchClient';
import { refreshWorkbench } from './refreshWorkbench';

export async function saveProjectStatus(
  projectId: string,
  input: WorkbenchProjectStatusInput,
): Promise<void> {
  await setProjectStatus(projectId, input);
  await refreshWorkbench();
}

export async function removeProjectStatus(projectId: string): Promise<void> {
  await clearProjectStatus(projectId);
  await refreshWorkbench();
}
