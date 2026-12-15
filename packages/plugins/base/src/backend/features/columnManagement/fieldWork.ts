import type { PluginFieldWorkerEntry } from '@plugin/backend/semanticFields';
import {
  columnMessage,
  isColumnFieldWork,
} from '../../../shared/features/columnManagement/messages';
import { requireBaseProject } from '../baseDocument/content';
import { applyColumnMutation, previewColumnType } from './columnMutation';

export const run: PluginFieldWorkerEntry = (db, payload, recordChange) => {
  const message = columnMessage.parse(payload);
  if (!isColumnFieldWork(message))
    throw new Error('此字段作业只接受改名、删除、唯一约束、改型预览、确认和撤回。');
  const project = requireBaseProject(db, message.request.containerId);
  return message.op === 'columnPreview'
    ? previewColumnType(db, project, message.request)
    : applyColumnMutation(db, project, message.request, recordChange);
};
