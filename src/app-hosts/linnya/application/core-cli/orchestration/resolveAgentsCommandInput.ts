import { AGENT_PORTRAITS, isAgentIconId, isAgentPortraitId } from '@app/schemas/agent-icons';
import {
  CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH,
  customAgentNameKey,
  type CustomAgent,
  type CustomAgentDefinition,
  type CustomAgentIcon,
  type CustomAgentModel,
  type CustomAgentSkills,
} from '@app/schemas/custom-agents';
import { createScheduledChatModelAvailability } from 'src/app-hosts/linnya/adapters/scheduled-tasks/readScheduledChatModel';
import type { CustomAgents } from 'src/domains/custom-agents';
import { modelCatalog } from 'src/domains/model-catalog';
import { providerAccountRegistry } from 'src/domains/provider-account';
import { filterAvailableSkills } from 'src/features/skills/availability';
import { getAllSkillMetadata } from 'src/features/skills/catalog';
import { customAgentDefinitionId } from '../../../agent-registry/userAgentIdentity';
import { decodePhysicalFileText, PhysicalFileReadError } from '../../file-read';
import type { AgentsProjectsOption, AgentsUpdateFields } from '../functions/parseAgentsCommand';
import { readConversationWorkFileBytes } from './conversationImageFiles';

/** 用户或模型给的内容不能用：编号不存在、文件读不出等。文字原样写到 stderr。 */
export class AgentsCommandInputError extends Error {}

const ID_PREFIX_MIN_LENGTH = 4;
/** UTF-8 一个字最多 4 字节；先按字节挡住，不把大文件读进来再数字数。 */
const PROMPT_MAX_BYTES = CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH * 4;

/** 编号或名字解析：精确编号、精确名字，或至少 4 位的编号前缀；对不上唯一一个就列出来让调用方选，不猜。 */
export function findAgentByReference(service: CustomAgents, reference: string): CustomAgent {
  const trimmed = reference.trim();
  const agents = service.list({ scope: 'all' });
  const exactId = agents.find(agent => agent.id === trimmed || customAgentDefinitionId(agent.id) === trimmed);
  if (exactId) return exactId;
  const nameKey = customAgentNameKey(trimmed);
  const exactName = agents.find(agent => customAgentNameKey(agent.definition.name) === nameKey);
  if (exactName) return exactName;
  if (trimmed.length < ID_PREFIX_MIN_LENGTH) {
    throw new AgentsCommandInputError(`not_found No agent is named "${trimmed}"; id prefixes need at least ${ID_PREFIX_MIN_LENGTH} characters.`);
  }
  const [match, ...others] = agents.filter(agent => agent.id.startsWith(trimmed));
  if (!match) throw new AgentsCommandInputError(`not_found No agent name or id matches "${trimmed}". Run \`linnya agents list --all\`.`);
  if (others.length > 0) {
    const candidates = [match, ...others].map(agent => `${agent.id}  ${agent.definition.name}`).join('\n');
    throw new AgentsCommandInputError(`id_ambiguous "${trimmed}" matches several agents:\n${candidates}`);
  }
  return match;
}

async function readPrompt(root: string, reference: string, signal: AbortSignal): Promise<string> {
  const read = await readConversationWorkFileBytes(root, reference, signal, PROMPT_MAX_BYTES);
  if (read.status === 'unreadable') {
    throw new AgentsCommandInputError(`prompt_file_unreadable "${reference}" is not a regular file inside this conversation's work directory.`);
  }
  const tooLong = `prompt_too_long "${reference}" exceeds ${CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH} characters.`;
  if (read.status === 'too_large') throw new AgentsCommandInputError(tooLong);
  let text: string;
  try {
    ({ text } = decodePhysicalFileText({ bytes: Buffer.from(read.bytes), fileName: read.fileName }));
  } catch (error) {
    if (!(error instanceof PhysicalFileReadError)) throw error;
    throw new AgentsCommandInputError(`prompt_not_text "${reference}" is not a UTF-8 text file.`);
  }
  if (text.trim().length === 0) throw new AgentsCommandInputError(`prompt_empty "${reference}" is empty.`);
  if (text.length > CUSTOM_AGENT_SYSTEM_PROMPT_MAX_LENGTH) throw new AgentsCommandInputError(tooLong);
  return text;
}

function requireIcon(icon: CustomAgentIcon): CustomAgentIcon {
  if (icon.kind === 'builtin' && !isAgentIconId(icon.id)) {
    throw new AgentsCommandInputError(`icon_not_found Unknown built-in icon "${icon.id}". Run \`linnya icons list\`.`);
  }
  if (icon.kind === 'portrait' && !isAgentPortraitId(icon.id)) {
    // 用户说的是人物的名字或长相，编号只有这里能查到，所以一起列出来。
    const available = AGENT_PORTRAITS.map(portrait => `${portrait.id}  ${portrait.title}  ${portrait.look}`).join('\n');
    throw new AgentsCommandInputError(`icon_not_found Unknown portrait "${icon.id}". Available:\n${available}`);
  }
  return icon;
}

/** 手绘人物不用图标配色。写了不会有任何变化，所以直接说明该怎么给人物选背景。 */
export function requireColorOptionsApply(icon: CustomAgentIcon, fields: AgentsUpdateFields): void {
  if (icon.kind !== 'portrait' || (fields.color === undefined && fields.iconColor === undefined)) return;
  throw new AgentsCommandInputError(`color_not_applicable --color and --icon-color do not change a portrait. Set its background with --icon portrait:${icon.id}:<background color>.`);
}

function requireSkills(skills: CustomAgentSkills): CustomAgentSkills {
  if (skills.mode !== 'selected') return skills;
  const available = new Set(filterAvailableSkills(getAllSkillMetadata()).map(skill => skill.name));
  const missing = skills.names.filter(name => !available.has(name));
  if (missing.length > 0) {
    throw new AgentsCommandInputError(`skill_not_found ${missing.join(', ')}. Available skills: ${[...available].sort().join(', ')}`);
  }
  return skills;
}

function requireModel(model: CustomAgentModel): CustomAgentModel {
  if (model.kind !== 'fixed') return model;
  const isAvailable = createScheduledChatModelAvailability(modelCatalog, providerAccountRegistry, false);
  if (isAvailable(model.modelConfigId)) return model;
  // 用户说的是模型名字，编号只有这里能查到，所以连名字一起列。
  const available = modelCatalog.getModels()
    .filter(candidate => isAvailable(candidate.id))
    .map(candidate => `${candidate.id}  ${candidate.display_name}`);
  throw new AgentsCommandInputError(`model_unavailable "${model.modelConfigId}" is not an available chat model id. Available:\n${available.join('\n') || '(none)'}`);
}

function toProjectIds(option: AgentsProjectsOption, currentProjectId: string | undefined): string[] {
  if (option.kind === 'all') return [];
  if (option.kind === 'ids') return [...option.ids];
  if (!currentProjectId) throw new AgentsCommandInputError('project_not_found --projects this needs a conversation that belongs to a project.');
  return [currentProjectId];
}

/**
 * 把命令里写出的选项变成要改的字段。写出来的图标、技能、模型必须存在；没写的不检查，
 * 所以某个技能后来被卸载了，仍能只改名字。项目是否存在由 domain 在写入时检查。
 */
export async function resolveAgentChanges(input: {
  readonly conversationRoot: string;
  readonly currentProjectId: string | undefined;
  readonly fields: AgentsUpdateFields;
  readonly signal: AbortSignal;
}): Promise<Partial<CustomAgentDefinition>> {
  const { fields } = input;
  return {
    ...(fields.name === undefined ? {} : { name: fields.name }),
    ...(fields.description === undefined ? {} : { description: fields.description }),
    ...(fields.promptFile === undefined
      ? {} : { systemPrompt: await readPrompt(input.conversationRoot, fields.promptFile, input.signal) }),
    ...(fields.icon === undefined ? {} : { icon: requireIcon(fields.icon) }),
    ...(fields.skills === undefined ? {} : { skills: requireSkills(fields.skills) }),
    ...(fields.model === undefined ? {} : { model: requireModel(fields.model) }),
    ...(fields.permissionCap === undefined ? {} : { permissionCap: fields.permissionCap }),
    ...(fields.invocable === undefined ? {} : { invocable: fields.invocable }),
    ...(fields.canDelegate === undefined ? {} : { canDelegate: fields.canDelegate }),
    ...(fields.projects === undefined ? {} : { projectIds: toProjectIds(fields.projects, input.currentProjectId) }),
  };
}
