export type { ProjectTemplateEntry, ProjectTemplateRef } from './definitions/projectTemplate';
export {
  BLANK_PROJECT_TEMPLATE_KEY,
  buildProjectTemplateOptions,
  projectTemplateInitializationNotice,
  resolveProjectTemplateSelection,
} from './functions/projectTemplateChoices';
export { loadProjectTemplates } from './orchestration/loadProjectTemplates';
