import {
  CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH,
  CUSTOM_AGENT_MAX_PROJECTS,
  CUSTOM_AGENT_MAX_SELECTED_SKILLS,
  CUSTOM_AGENT_NAME_MAX_LENGTH,
  CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH,
  defaultCustomAgentColor,
  defaultCustomAgentIcon,
  type CustomAgentColor,
  type CustomAgentDefinition,
  type CustomAgentIcon,
  type CustomAgentModel,
  type CustomAgentSkills,
} from '@app/schemas/custom-agents';
import type { CustomAgentDraft, CustomAgentFieldErrors } from '../definitions/customAgentDraft';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';

const CONTROL_CHAR_PATTERN = /\p{Cc}/u;

/** 新建空白草稿：颜色从七种彩色里自动挑最少用的，图标随名称实时生成。 */
export function createNewCustomAgentDraft(options: {
  readonly usedColors: readonly CustomAgentColor[];
  readonly defaultProjectId: string | null;
}): CustomAgentDraft {
  return {
    name: '',
    description: '',
    systemPrompt: '',
    icon: null,
    color: defaultCustomAgentColor(options.usedColors),
    skillsMode: 'all',
    selectedSkills: [],
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    invocable: true,
    canDelegate: false,
    projectIds: options.defaultProjectId ? [options.defaultProjectId] : [],
  };
}

/** 合同定义转编辑草稿，完整保留已不存在的模型和未安装的技能。 */
export function draftFromDefinition(definition: CustomAgentDefinition): CustomAgentDraft {
  return {
    name: definition.name,
    description: definition.description,
    systemPrompt: definition.systemPrompt,
    icon: { ...definition.icon },
    color: definition.color,
    skillsMode: definition.skills.mode,
    selectedSkills: definition.skills.mode === 'selected' ? [...definition.skills.names] : [],
    model: definition.model.kind === 'fixed'
      ? { kind: 'fixed', modelConfigId: definition.model.modelConfigId }
      : { kind: 'inherit' },
    permissionCap: definition.permissionCap,
    invocable: definition.invocable,
    canDelegate: definition.canDelegate,
    projectIds: [...definition.projectIds],
  };
}

/** 当前在编辑页头部预览的图标；用户明确选过图标时保持所选，没选过才按名称首字实时生成，空名称时仅显示底色。 */
export function resolveDraftPreviewIcon(draft: CustomAgentDraft): CustomAgentIcon {
  if (draft.icon) return draft.icon;
  const trimmed = draft.name.trim();
  return trimmed ? defaultCustomAgentIcon(trimmed) : { kind: 'text', text: '' };
}

function buildSkillsFromDraft(draft: CustomAgentDraft): CustomAgentSkills {
  if (draft.skillsMode === 'all') return { mode: 'all' };
  if (draft.skillsMode === 'none') return { mode: 'none' };
  return { mode: 'selected', names: [...draft.selectedSkills] };
}

/** 草稿转合同定义；调用前须通过 validateCustomAgentDraft。选过图标就用所选，没选过才用名称首字。 */
export function draftToDefinition(draft: CustomAgentDraft): CustomAgentDefinition {
  const name = draft.name.trim();
  const icon: CustomAgentIcon = draft.icon
    ? { ...draft.icon }
    : defaultCustomAgentIcon(name);
  return {
    name,
    description: draft.description,
    systemPrompt: draft.systemPrompt,
    icon,
    color: draft.color,
    skills: buildSkillsFromDraft(draft),
    model: draft.model.kind === 'fixed'
      ? { kind: 'fixed', modelConfigId: draft.model.modelConfigId }
      : { kind: 'inherit' },
    permissionCap: draft.permissionCap,
    invocable: draft.invocable,
    canDelegate: draft.canDelegate,
    projectIds: [...draft.projectIds],
  };
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function areIconsEqual(a: CustomAgentIcon, b: CustomAgentIcon): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'builtin' && b.kind === 'builtin') return a.id === b.id;
  if (a.kind === 'custom' && b.kind === 'custom') return a.iconId === b.iconId;
  if (a.kind === 'text' && b.kind === 'text') return a.text === b.text;
  return false;
}

function areModelsEqual(a: CustomAgentModel, b: CustomAgentModel): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'fixed' && b.kind === 'fixed') return a.modelConfigId === b.modelConfigId;
  return true;
}

function areSkillsEqual(a: CustomAgentSkills, b: CustomAgentSkills): boolean {
  if (a.mode !== b.mode) return false;
  if (a.mode === 'selected' && b.mode === 'selected') {
    return areStringArraysEqual(a.names, b.names);
  }
  return true;
}

/**
 * 判断草稿相对基准草稿是否有未保存的改动。
 * 编辑已有 Agent 时基准是 draftFromDefinition(已保存的定义)，新建时是初始草稿。
 */
export function isCustomAgentDraftDirty(
  draft: CustomAgentDraft,
  baseline: CustomAgentDraft,
): boolean {
  return (
    draft.name.trim() !== baseline.name.trim()
    || draft.description !== baseline.description
    || draft.systemPrompt !== baseline.systemPrompt
    || !areIconsEqual(resolveDraftPreviewIcon(draft), resolveDraftPreviewIcon(baseline))
    || draft.color !== baseline.color
    || !areSkillsEqual(buildSkillsFromDraft(draft), buildSkillsFromDraft(baseline))
    || !areModelsEqual(draft.model, baseline.model)
    || draft.permissionCap !== baseline.permissionCap
    || draft.invocable !== baseline.invocable
    || draft.canDelegate !== baseline.canDelegate
    || !areStringArraysEqual(draft.projectIds, baseline.projectIds)
  );
}

/** 生成“让 Linnya 画”预填提示词：有名称时带上名称，无名称时用通用句式。 */
export function buildDrawAgentIconPrompt(
  agentName: string,
  message: CustomAgentMessageResolver,
): string {
  const trimmed = agentName.trim();
  return trimmed
    ? message('customAgents.editor.drawIconPromptNamed', { name: trimmed })
    : message('customAgents.editor.drawIconPromptDefault');
}

/** 名称的校验提示，没有问题时返回空字符串；编辑页和改名恢复弹窗共用。 */
export function validateCustomAgentName(rawName: string, message: CustomAgentMessageResolver): string {
  const name = rawName.trim();
  if (!name) return message('customAgents.validation.nameRequired');
  if (name.length > CUSTOM_AGENT_NAME_MAX_LENGTH) {
    return message('customAgents.validation.nameTooLong', { max: CUSTOM_AGENT_NAME_MAX_LENGTH });
  }
  return CONTROL_CHAR_PATTERN.test(name) ? message('customAgents.validation.nameControlChars') : '';
}

/** 校验草稿字段，错误按字段归类以便展示在对应输入下方。 */
export function validateCustomAgentDraft(
  draft: CustomAgentDraft,
  message: CustomAgentMessageResolver,
): CustomAgentFieldErrors {
  const errors: {
    name?: string;
    description?: string;
    systemPrompt?: string;
    skills?: string;
    projectIds?: string;
  } = {};

  const nameError = validateCustomAgentName(draft.name, message);
  if (nameError) errors.name = nameError;

  if (!draft.description.trim()) {
    errors.description = message('customAgents.validation.descriptionRequired');
  } else if (draft.description.length > CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH) {
    errors.description = message('customAgents.validation.descriptionTooLong', { max: CUSTOM_AGENT_DESCRIPTION_MAX_LENGTH });
  }

  if (!draft.systemPrompt.trim()) {
    errors.systemPrompt = message('customAgents.validation.systemPromptRequired');
  } else if (draft.systemPrompt.length > CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH) {
    errors.systemPrompt = message('customAgents.validation.systemPromptTooLong', { max: CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH });
  }

  if (draft.skillsMode === 'selected') {
    if (draft.selectedSkills.length === 0) {
      errors.skills = message('customAgents.validation.skillsRequired');
    } else if (draft.selectedSkills.length > CUSTOM_AGENT_MAX_SELECTED_SKILLS) {
      errors.skills = message('customAgents.validation.skillsTooMany', { max: CUSTOM_AGENT_MAX_SELECTED_SKILLS });
    }
  }

  if (draft.projectIds.length > CUSTOM_AGENT_MAX_PROJECTS) {
    errors.projectIds = message('customAgents.validation.projectsTooMany', { max: CUSTOM_AGENT_MAX_PROJECTS });
  }

  return errors;
}

export function hasCustomAgentFieldErrors(errors: CustomAgentFieldErrors): boolean {
  return Boolean(
    errors.name
    || errors.description
    || errors.systemPrompt
    || errors.skills
    || errors.projectIds,
  );
}

export interface CustomAgentFieldTouched {
  readonly name: boolean;
  readonly description: boolean;
  readonly systemPrompt: boolean;
  readonly skills: boolean;
}

/**
 * 决定当前各字段是否展示错误：服务端错误立即展示；本地校验在尝试提交、失焦或已有输入超限时展示，避免新建空白页一打开满屏红字。
 */
export function resolveVisibleCustomAgentFieldErrors(params: {
  readonly draft: CustomAgentDraft;
  readonly validationErrors: CustomAgentFieldErrors;
  readonly serverErrors: CustomAgentFieldErrors;
  readonly touched: CustomAgentFieldTouched;
  readonly attempted: boolean;
}): CustomAgentFieldErrors {
  const { draft, validationErrors, serverErrors, touched, attempted } = params;
  const showName = Boolean(serverErrors.name)
    || attempted
    || touched.name
    || (draft.name.trim().length > 0 && Boolean(validationErrors.name));
  const showDescription = attempted
    || touched.description
    || (draft.description.trim().length > 0 && Boolean(validationErrors.description));
  const showSystemPrompt = attempted
    || touched.systemPrompt
    || (draft.systemPrompt.trim().length > 0 && Boolean(validationErrors.systemPrompt));
  const showSkills = attempted
    || touched.skills
    || (draft.skillsMode === 'selected' && draft.selectedSkills.length > 0 && Boolean(validationErrors.skills));
  const showProjects = Boolean(serverErrors.projectIds) || Boolean(validationErrors.projectIds);

  return {
    ...(showName ? { name: serverErrors.name ?? validationErrors.name } : {}),
    ...(showDescription ? { description: validationErrors.description } : {}),
    ...(showSystemPrompt ? { systemPrompt: validationErrors.systemPrompt } : {}),
    ...(showSkills ? { skills: validationErrors.skills } : {}),
    ...(showProjects ? { projectIds: serverErrors.projectIds ?? validationErrors.projectIds } : {}),
  };
}
