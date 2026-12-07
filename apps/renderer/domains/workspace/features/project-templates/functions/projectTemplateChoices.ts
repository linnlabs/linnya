import type { CustomSelectOption } from '@linnya/renderer-ui';
import type { ProjectCreationResult } from '@app/schemas';
import type { WorkspaceMessageKey } from '../../../definitions/workspaceMessages';
import type { ProjectTemplateEntry, ProjectTemplateRef } from '../definitions/projectTemplate';

/** “空白项目”不是插件模板，用空串作为下拉值，提交时不带模板。 */
export const BLANK_PROJECT_TEMPLATE_KEY = '';

/**
 * 下拉只接受基本类型的值，模板身份却是“插件 + 模板 ID”两段。
 * 两段各自编码再拼接，不同插件的同名模板不会撞值；提交时按值回查列表，不反向解析字符串。
 */
export function projectTemplateKey({ pluginId, id }: ProjectTemplateRef): string {
  return `${encodeURIComponent(pluginId)}/${encodeURIComponent(id)}`;
}

export interface ProjectTemplateOptionText {
  readonly blankName: string;
  readonly blankDescription: string;
  /** 模板名称与说明是插件自己的文案键，由调用方按当前语言解析。 */
  readonly resolvePluginText: (key: string) => string;
}

/** 第一项固定是空白项目（默认），其后按 Host 给出的启用顺序排列插件模板。 */
export function buildProjectTemplateOptions(
  entries: readonly ProjectTemplateEntry[],
  text: ProjectTemplateOptionText,
): CustomSelectOption<string>[] {
  return [
    { value: BLANK_PROJECT_TEMPLATE_KEY, text: text.blankName, description: text.blankDescription },
    ...entries.map(entry => ({
      value: projectTemplateKey(entry),
      text: text.resolvePluginText(entry.nameKey),
      description: text.resolvePluginText(entry.descriptionKey),
    })),
  ];
}

/** 把下拉当前值归一成创建请求里的模板标识；空白项目或已不在列表里的值都不带模板。 */
export function resolveProjectTemplateSelection(
  entries: readonly ProjectTemplateEntry[],
  key: string,
): ProjectTemplateRef | undefined {
  if (key === BLANK_PROJECT_TEMPLATE_KEY) return undefined;
  const entry = entries.find(candidate => projectTemplateKey(candidate) === key);
  return entry ? { pluginId: entry.pluginId, id: entry.id } : undefined;
}

/**
 * 模板初始化发生在项目提交之后，失败或模板已撤下时项目依然存在。
 * 这里只决定要不要额外提示；插件给的失败原因是未翻译的原始错误，只记日志、不进用户提示。
 */
export function projectTemplateInitializationNotice(
  initialization: ProjectCreationResult['initialization'],
): WorkspaceMessageKey | null {
  switch (initialization?.status) {
    case 'failed':
      return 'workspace.project.operation.createdButTemplateFailed';
    case 'unavailable':
      return 'workspace.project.operation.createdButTemplateUnavailable';
    default:
      return null;
  }
}
