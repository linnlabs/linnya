import type { CustomAgentModel } from '@app/schemas/custom-agents';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';

export const INHERIT_MODEL_VALUE = '__inherit__';
export const EMPTY_OPTION_VALUE = '__empty__';

export interface CustomAgentCatalogModelSummary {
  readonly id: string;
  readonly display_name?: string;
}

export interface CustomAgentProjectOptionSummary {
  readonly id: string;
  readonly name: string;
}

/**
 * 组装模型下拉选项：首项为“跟随对话”；若当前固定模型已不在可用列表里，则插一条禁用的“不可用”项以保留原值。
 */
export function buildCustomAgentModelOptions(params: {
  readonly currentModel: CustomAgentModel;
  readonly pickerOptions: readonly CustomSelectOption<string>[];
  readonly knownModelIds: ReadonlySet<string> | ReadonlyMap<string, string>;
  readonly catalogModels: readonly CustomAgentCatalogModelSummary[];
  readonly message: CustomAgentMessageResolver;
}): CustomSelectOption<string>[] {
  const fixedId = params.currentModel.kind === 'fixed' ? params.currentModel.modelConfigId : null;
  const unavailableOption: CustomSelectOption<string>[] = [];

  if (fixedId && !params.knownModelIds.has(fixedId)) {
    const knownCatalogName = params.catalogModels.find(model => model.id === fixedId)?.display_name ?? null;
    unavailableOption.push({
      value: fixedId,
      text: knownCatalogName
        ? params.message('customAgents.editor.modelUnavailable', { name: knownCatalogName })
        : params.message('customAgents.editor.modelUnknownUnavailable'),
      disabled: true,
    });
  }

  return [
    { value: INHERIT_MODEL_VALUE, text: params.message('customAgents.editor.modelFollow') },
    ...unavailableOption,
    ...params.pickerOptions,
  ];
}

/** 生成“添加技能”菜单候选项，排除已选技能；全部已选或无可用技能时返回禁用空项。 */
export function buildAddableSkillOptions(params: {
  readonly availableSkills: readonly { readonly name: string }[];
  readonly selectedSkills: readonly string[];
  readonly emptyLabel: string;
}): CustomSelectOption<string>[] {
  const selected = new Set(params.selectedSkills);
  const candidates = params.availableSkills
    .filter(skill => !selected.has(skill.name))
    .map<CustomSelectOption<string>>(skill => ({
      value: skill.name,
      text: skill.name,
    }));
  if (candidates.length === 0) {
    return [{ value: EMPTY_OPTION_VALUE, text: params.emptyLabel, disabled: true }];
  }
  return candidates;
}

/** 生成“添加项目”菜单候选项，排除已选项目；无可添加项时返回禁用空项。 */
export function buildAddableProjectOptions(params: {
  readonly projects: readonly CustomAgentProjectOptionSummary[];
  readonly selectedProjectIds: readonly string[];
  readonly emptyLabel: string;
}): CustomSelectOption<string>[] {
  const selected = new Set(params.selectedProjectIds);
  const candidates = params.projects
    .filter(project => !selected.has(project.id))
    .map<CustomSelectOption<string>>(project => ({
      value: project.id,
      text: project.name,
    }));
  if (candidates.length === 0) {
    return [{ value: EMPTY_OPTION_VALUE, text: params.emptyLabel, disabled: true }];
  }
  return candidates;
}
