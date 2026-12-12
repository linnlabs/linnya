import { createProjectTemplateTestRuntime } from '../project-templates/testRuntime';
import { defineProjectTemplateContract } from './projectTemplateContract';

defineProjectTemplateContract('内存', (pluginId, templates) =>
  createProjectTemplateTestRuntime(templates.map(template => ({ pluginId, template }))));
