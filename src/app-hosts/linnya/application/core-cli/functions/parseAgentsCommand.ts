import { parseArgs } from 'node:util';
import {
  CustomAgentHueSchema,
  CustomAgentIconSchema,
  CustomAgentSkillsSchema,
  type CustomAgentHue,
  type CustomAgentIcon,
  type CustomAgentModel,
  type CustomAgentPermissionCap,
  type CustomAgentSkills,
} from '@app/schemas/custom-agents';
import {
  parseAgentBackgroundColor,
  parseAgentIconColor,
  type AgentColorBackground,
} from './agentColors';

export const AGENTS_USAGE = [
  'linnya agents list [--all] [--json]',
  'linnya agents show <id> [--prompt] [--json]',
  'linnya agents create --name NAME --description TEXT --prompt-file FILE [options]',
  'linnya agents update <id> [--version N] [--name NAME] [--description TEXT] [--prompt-file FILE] [options]',
  'Options:',
  '  --icon builtin:<id>|portrait:<id>[:<background color>]|text:<one or two characters>',
  '  --color gray|teal|blue|violet|rose|orange|amber|olive (add -solid for a dark background)',
  '  --icon-color gray|teal|blue|violet|rose|orange|amber|olive|follow',
  '  --color and --icon-color apply to builtin and text icons only.',
  '  --skills all|none|name,name',
  '  --model follow|<model id>',
  '  --permission follow|standard|read_only (follow is the widest: same as the conversation)',
  '  --projects this|all|<id>,<id>',
  '  --callable on|off',
  '  --can-delegate on|off',
  '--prompt-file is a file in this conversation work directory. update with --prompt-file requires --version.',
].join('\n');

export type AgentsProjectsOption =
  | { readonly kind: 'this' }
  | { readonly kind: 'all' }
  | { readonly kind: 'ids'; readonly ids: readonly string[] };

export interface AgentsCommonFields {
  readonly icon?: CustomAgentIcon;
  readonly color?: AgentColorBackground;
  readonly iconColor?: CustomAgentHue | null;
  readonly skills?: CustomAgentSkills;
  readonly model?: CustomAgentModel;
  readonly permissionCap?: CustomAgentPermissionCap;
  readonly projects?: AgentsProjectsOption;
  readonly invocable?: boolean;
  readonly canDelegate?: boolean;
}

export interface AgentsCreateFields extends AgentsCommonFields {
  readonly name: string;
  readonly description: string;
  readonly promptFile: string;
}

export interface AgentsUpdateFields extends AgentsCommonFields {
  readonly name?: string;
  readonly description?: string;
  readonly promptFile?: string;
}

export type AgentsCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'list'; readonly all: boolean; readonly json: boolean }
  | { readonly kind: 'show'; readonly id: string; readonly prompt: boolean; readonly json: boolean }
  | { readonly kind: 'create'; readonly fields: AgentsCreateFields }
  | { readonly kind: 'update'; readonly id: string; readonly version: number | undefined; readonly fields: AgentsUpdateFields };

interface StringOptionValues {
  readonly icon?: string | undefined;
  readonly color?: string | undefined;
  readonly 'icon-color'?: string | undefined;
  readonly skills?: string | undefined;
  readonly model?: string | undefined;
  readonly permission?: string | undefined;
  readonly projects?: string | undefined;
  readonly callable?: string | undefined;
  readonly 'can-delegate'?: string | undefined;
}

interface SharedOptionDefs {
  readonly help: { readonly type: 'boolean'; readonly default: false };
  readonly icon: { readonly type: 'string' };
  readonly color: { readonly type: 'string' };
  readonly 'icon-color': { readonly type: 'string' };
  readonly skills: { readonly type: 'string' };
  readonly model: { readonly type: 'string' };
  readonly permission: { readonly type: 'string' };
  readonly projects: { readonly type: 'string' };
  readonly callable: { readonly type: 'string' };
  readonly 'can-delegate': { readonly type: 'string' };
}

const SHARED_OPTIONS: SharedOptionDefs = {
  help: { type: 'boolean', default: false },
  icon: { type: 'string' },
  color: { type: 'string' },
  'icon-color': { type: 'string' },
  skills: { type: 'string' },
  model: { type: 'string' },
  permission: { type: 'string' },
  projects: { type: 'string' },
  callable: { type: 'string' },
  'can-delegate': { type: 'string' },
};

const ICON_FORMAT_ERROR = '--icon must be builtin:<id>, portrait:<id>[:<background color>] or text:<one or two characters>';

/** `portrait:<id>` 是无背景，`portrait:<id>:<色相>` 是浅色背景。 */
function parsePortrait(payload: string): CustomAgentIcon {
  const [id = '', background, ...rest] = payload.split(':').map(part => part.trim());
  if (!id || rest.length > 0) throw new Error(ICON_FORMAT_ERROR);
  if (background === undefined) return { kind: 'portrait', id, background: null };
  const hue = CustomAgentHueSchema.safeParse(background);
  if (!hue.success) throw new Error(`--icon portrait background must be one of ${CustomAgentHueSchema.options.join(', ')}`);
  return { kind: 'portrait', id, background: hue.data };
}

function parseIcon(raw: string): CustomAgentIcon {
  const value = raw.trim();
  const separator = value.indexOf(':');
  if (separator < 1) throw new Error(ICON_FORMAT_ERROR);
  const kind = value.slice(0, separator);
  const payload = value.slice(separator + 1);
  if (kind === 'builtin') {
    const id = payload.trim();
    if (!id) throw new Error('--icon builtin: requires an id');
    return { kind: 'builtin', id };
  }
  if (kind === 'portrait') return parsePortrait(payload);
  if (kind === 'text') {
    const parsed = CustomAgentIconSchema.safeParse({ kind: 'text', text: payload });
    if (!parsed.success) {
      throw new Error(parsed.error.issues[0]?.message ?? 'Invalid --icon text');
    }
    return parsed.data;
  }
  throw new Error(ICON_FORMAT_ERROR);
}

function parseSkills(raw: string): CustomAgentSkills {
  const value = raw.trim();
  if (value === 'all') return { mode: 'all' };
  if (value === 'none') return { mode: 'none' };
  const names = value.split(/[,，]/u).map(name => name.trim());
  if (names.length === 0 || names.some(name => name.length === 0)) {
    throw new Error('--skills accepts all, none, or comma-separated skill names');
  }
  const parsed = CustomAgentSkillsSchema.safeParse({ mode: 'selected', names });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'Invalid --skills list');
  }
  return parsed.data;
}

function parseModel(raw: string): CustomAgentModel {
  const value = raw.trim();
  if (!value) throw new Error('--model requires follow or a model id');
  return value === 'follow' ? { kind: 'inherit' } : { kind: 'fixed', modelConfigId: value };
}

function parsePermission(raw: string): CustomAgentPermissionCap {
  switch (raw.trim()) {
    case 'follow': return 'inherit';
    case 'standard': return 'standard';
    case 'read_only': return 'read_only';
    default: throw new Error('--permission must be follow, standard or read_only');
  }
}

function parseProjects(raw: string): AgentsProjectsOption {
  const value = raw.trim();
  if (value === 'this') return { kind: 'this' };
  if (value === 'all') return { kind: 'all' };
  const ids = value.split(/[,，]/u).map(id => id.trim());
  if (ids.length === 0 || ids.some(id => id.length === 0)) {
    throw new Error('--projects accepts this, all, or comma-separated project ids');
  }
  if (new Set(ids).size !== ids.length) throw new Error('--projects cannot repeat a project id');
  return { kind: 'ids', ids };
}

function parseOnOff(option: 'callable' | 'can-delegate', raw: string): boolean {
  switch (raw.trim()) {
    case 'on': return true;
    case 'off': return false;
    default: throw new Error(`--${option} must be on or off`);
  }
}

function parseVersion(raw: string): number {
  const value = raw.trim();
  if (!/^\d+$/u.test(value)) throw new Error('--version must be a positive integer');
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('--version must be a positive integer');
  return version;
}

function commonFields(values: StringOptionValues): AgentsCommonFields {
  return {
    ...(values.icon === undefined ? {} : { icon: parseIcon(values.icon) }),
    ...(values.color === undefined ? {} : { color: parseAgentBackgroundColor(values.color) }),
    ...(values['icon-color'] === undefined ? {} : { iconColor: parseAgentIconColor(values['icon-color']) }),
    ...(values.skills === undefined ? {} : { skills: parseSkills(values.skills) }),
    ...(values.model === undefined ? {} : { model: parseModel(values.model) }),
    ...(values.permission === undefined ? {} : { permissionCap: parsePermission(values.permission) }),
    ...(values.projects === undefined ? {} : { projects: parseProjects(values.projects) }),
    ...(values.callable === undefined ? {} : { invocable: parseOnOff('callable', values.callable) }),
    ...(values['can-delegate'] === undefined ? {} : { canDelegate: parseOnOff('can-delegate', values['can-delegate']) }),
  };
}

function parseList(argv: readonly string[]): AgentsCommand {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      all: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) return { kind: 'help' };
  if (positionals.length > 0) throw new Error('list does not take positional arguments');
  return { kind: 'list', all: values.all, json: values.json };
}

function parseShow(argv: readonly string[]): AgentsCommand {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      prompt: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) return { kind: 'help' };
  const [id, ...extra] = positionals;
  if (id === undefined || !id.trim() || extra.length > 0) throw new Error('show takes exactly one agent id');
  return { kind: 'show', id: id.trim(), prompt: values.prompt, json: values.json };
}

function parseCreate(argv: readonly string[]): AgentsCommand {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      ...SHARED_OPTIONS,
      name: { type: 'string' },
      description: { type: 'string' },
      'prompt-file': { type: 'string' },
    },
  });
  if (values.help) return { kind: 'help' };
  if (positionals.length > 0) throw new Error('create does not take positional arguments');
  if (!values.name?.trim()) throw new Error('create requires --name');
  if (values.description === undefined) throw new Error('create requires --description');
  const promptFile = values['prompt-file'];
  if (promptFile === undefined || !promptFile.trim()) throw new Error('create requires --prompt-file');
  return {
    kind: 'create',
    fields: {
      ...commonFields(values),
      name: values.name,
      description: values.description,
      promptFile,
    },
  };
}

function parseUpdate(argv: readonly string[]): AgentsCommand {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      ...SHARED_OPTIONS,
      version: { type: 'string' },
      name: { type: 'string' },
      description: { type: 'string' },
      'prompt-file': { type: 'string' },
    },
  });
  if (values.help) return { kind: 'help' };
  const [id, ...extra] = positionals;
  if (id === undefined || !id.trim() || extra.length > 0) throw new Error('update takes exactly one agent id');
  const promptFile = values['prompt-file'];
  if (promptFile !== undefined && !promptFile.trim()) throw new Error('--prompt-file cannot be empty');
  const version = values.version === undefined ? undefined : parseVersion(values.version);
  if (promptFile !== undefined && version === undefined) {
    throw new Error('update with --prompt-file requires --version because it replaces the whole prompt');
  }
  return {
    kind: 'update',
    id: id.trim(),
    version,
    fields: {
      ...commonFields(values),
      ...(values.name === undefined ? {} : { name: values.name }),
      ...(values.description === undefined ? {} : { description: values.description }),
      ...(promptFile === undefined ? {} : { promptFile }),
    },
  };
}

/** argv 不含前面的 `agents`。 */
export function parseAgentsCommand(argv: readonly string[]): AgentsCommand {
  const [subcommand, ...rest] = argv;
  if (subcommand === undefined || subcommand === '--help' || subcommand === '-h') return { kind: 'help' };
  if (subcommand === 'list') return parseList(rest);
  if (subcommand === 'show') return parseShow(rest);
  if (subcommand === 'create') return parseCreate(rest);
  if (subcommand === 'update') return parseUpdate(rest);
  throw new Error(`Unknown subcommand: ${subcommand}`);
}
