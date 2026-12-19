import type { WorkbenchProject } from '@app/schemas/workbench';
import { compareNeeds } from './projectNeeds';

/** 要用户动手的项目在前，其中谁的第一件事更急谁先；其次正在跑的、有异常的；同类按最近有动静排。 */
export function compareProjects(left: WorkbenchProject, right: WorkbenchProject): number {
  const [first, second] = [left.needs[0], right.needs[0]];
  if (first && second) return compareNeeds(first, second);
  return rank(left) - rank(right) || right.last_active_at - left.last_active_at || left.name.localeCompare(right.name);
}

function rank(project: WorkbenchProject): number {
  if (project.needs.length > 0) return 0;
  if (project.running.length > 0) return 1;
  return project.notices.length > 0 ? 2 : 3;
}
