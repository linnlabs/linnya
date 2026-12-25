import { executeSchemaCliWork, type SchemaCliExecution, type SchemaCliWork } from './executeSchemaCliWork';
import { createHostSemanticLayer, readSemanticSchemaOverview } from '../../semantic-schema';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import { formatSharedCommandHelp } from '@app/schemas/linnya-command-usage';
import type { LinnyaCommandEnvironment } from '@app/schemas/linnya-commands';
import type {
  BackendPluginCliAccessPlan,
  BackendPluginCliExecutionContext,
  BackendPluginCliPreparation,
  BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import { readStoredRunActor, withActionActor, type ActionActor } from 'src/domains/action-ledger';
import { createDocumentReferenceOperations } from 'src/domains/document-references';
import {
  isSemanticRetypeChange,
  runSemanticQuery,
  assertDistinctFieldNames,
  findWorkspaceDefinition,
  SemanticLayerError,
  type SemanticObjectState,
  type SemanticPropertyDefinition,
  type SemanticQueryFilter,
  type SemanticTagField,
  type SqliteSemanticLayer,
} from 'src/domains/semantic-layer';
import {
  readWorkspaceDocumentIdentity,
  resolveWorkspaceDocumentPath,
} from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { readPersistedWorkspaceVfsNode } from 'src/features/workspace/vfs';
import { previewInRolledBackTransaction } from 'src/shared/database/previewInRolledBackTransaction';
import {
  describeChange,
  fitLines,
  fieldValuesJson,
  formatObject,
  formatSchema,
  formatSemanticError,
  formatTagLine,
  objectJson,
  projectOption,
  schemaJson,
  shellQuote,
} from '../functions/formatSemantic';
import {
  parseLinksCommand,
  parsePropsCommand,
  parseQueryCommand,
  parseSchemaCommand,
  type PropsChange,
  type PropsCommand,
  type QueryCommand,
  type RawTagField,
  type SchemaCommand,
  type SchemaManageOperation,
} from '../functions/parseSemanticCommands';
import { coerceCliValue, coerceQueryFilter, displayValue, findProperty } from '../functions/semanticCliValues';
import { savedFilterFromQuery } from '../functions/savedFilterFromQuery';
import { projectSavedFilterConditionKey, SemanticSchemaChangeSummarySchema, type SemanticSchemaOperation } from '@app/schemas';
import { createSqliteSavedFilterStore } from '../../../adapters/persistence/saved-filters';
import { formatSchemaChanges, schemaChangeText } from '../functions/formatSchemaChanges';

type SemanticCliCommand = 'schema' | 'props' | 'query' | 'links';

const TRUNCATED = '…输出已截短：收紧条件、减小 --limit，或用 --json。';

function access(write: boolean): BackendPluginCliAccessPlan {
  return {
    internalDataAccess: 'required', conversationFiles: write ? 'write' : 'none', externalFiles: 'denied',
    network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
  };
}

const ok = (stdout: string): BackendPluginCliResult => ({ exitCode: 0, stdout, stderr: '' });
const fail = (exitCode: number, stderr: string): BackendPluginCliResult => ({ exitCode, stdout: '', stderr: `${stderr.trimEnd()}\n` });
const json = (value: unknown) => ok(`${JSON.stringify(value)}\n`);

/** 批量写入里某份文档出错：带上路径再整体回滚。 */
class DocumentFailure extends Error {
  constructor(readonly path: string, readonly cause: SemanticLayerError) {
    super(cause.message);
  }
}

class CliFailure extends Error {}

interface Runtime {
  readonly db: Database.Database;
  readonly environment: LinnyaCommandEnvironment;
  readonly layer: SqliteSemanticLayer;
  readonly maxOutputCharacters: number;
}

function pathOf(db: Database.Database, documentId: string): string {
  const node = readPersistedWorkspaceVfsNode(db, documentId);
  return node ? `workspace:${node.path}` : `（已不在工作区：${documentId}）`;
}

function resolveDocument(db: Database.Database, projectId: string, path: string): string {
  let identity: ReturnType<typeof resolveWorkspaceDocumentPath>;
  try {
    identity = resolveWorkspaceDocumentPath(db, { projectId, path });
  } catch {
    identity = null;
  }
  if (!identity) throw new CliFailure(`object_not_found 当前项目里没有文档 ${path}`);
  return identity.id;
}

/**
 * 写入记到谁名下。对话里是发起命令的那次运行；外部终端的命令也在一次运行里执行，但写的人是外部调用方，
 * 那次运行只用来追溯。运行编号由 Host 冻结，不来自命令参数；找不到运行记录时按外部入口记账。
 */
function actorFor(
  db: Database.Database,
  environment: LinnyaCommandEnvironment,
  { agentRunId, conversationId }: BackendPluginCliExecutionContext,
): ActionActor {
  const run = agentRunId ? readStoredRunActor(db, agentRunId, conversationId ?? null) : undefined;
  if (!run) return { kind: 'external' };
  return environment === 'terminal' ? { kind: 'external', run } : run;
}

function tagFields(raw: readonly RawTagField[], properties: readonly SemanticPropertyDefinition[]): SemanticTagField[] {
  return raw.map(field => {
    const property = findProperty(properties, field.field);
    if (!property || field.defaultValue === null) return { propertyId: property?.id ?? field.field };
    const value = coerceCliValue(property, field.defaultValue);
    return value === null ? { propertyId: property.id } : { propertyId: property.id, defaultValue: value as SemanticTagField['defaultValue'] };
  });
}

function retypeOperation(operation: Extract<SchemaManageOperation, { op: 'change_property_type' }>): SemanticSchemaOperation {
  return { op: 'change_property_type', property: operation.property, value_type: operation.valueType };
}

/** 命令行的选项写法对应到已有选项：旧名=新名 改名，与已有同名的保留，其余新建。 */
function contractOperation(layer: SqliteSemanticLayer, operation: SchemaManageOperation): SemanticSchemaOperation {
  switch (operation.op) {
    case 'rename_tag': return { op: 'rename_tag', tag: operation.tag, name: operation.name, allow_similar: operation.allowSimilar };
    case 'merge_tags': return operation;
    case 'delete_tag': return operation;
    case 'rename_property':
      return { op: 'rename_property', property: operation.property, name: operation.name, allow_similar: operation.allowSimilar };
    case 'delete_property': return operation;
    case 'change_property_type': return retypeOperation(operation);
    case 'update_options': {
      const property = findProperty(layer.listProperties(), operation.property);
      if (!property) throw new SemanticLayerError('unknown_property', `没有字段“${operation.property}”`);
      const existing = (name: string) => property.options.find(option => option.name.toLowerCase() === name.toLowerCase());
      return {
        op: 'update_options',
        property: property.id,
        options: operation.options.map(option => {
          const match = existing(option.from ?? option.name);
          if (option.from !== null && !match) {
            throw new CliFailure(`invalid_definition “${property.name}”没有选项“${option.from}”；现有选项：${property.options.map(item => item.name).join('、')}`);
          }
          return match ? { id: match.id, name: option.name } : { name: option.name };
        }),
      };
    }
  }
}

/** 属于这个项目的对话；改动记录里只显示这些对话的标题。 */
function projectConversationIds(db: Database.Database, projectId: string | null, ids: readonly (string | null)[]): Set<string> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (!wanted.length || projectId === null) return new Set();
  return new Set(db.prepare<[string, string], { conversation_id: string }>(
    'SELECT conversation_id FROM conversations WHERE project_id = ? AND conversation_id IN (SELECT value FROM json_each(?))',
  ).all(projectId, JSON.stringify(wanted)).map(row => row.conversation_id));
}

function executeSchema(runtime: Runtime, projectId: string | null, command: Exclude<SchemaCommand, { kind: 'help' }>): BackendPluginCliResult {
  const { layer, environment } = runtime;
  switch (command.kind) {
    case 'manage': {
      const operation = contractOperation(layer, command.operation);
      return executeSchemaCliWork(runtime.db, projectId, { ...command, resolved: operation, environment });
    }
    case 'changes': {
      const changes = readSemanticSchemaOverview(runtime.db).changes.slice(0, command.limit);
      const visible = projectConversationIds(runtime.db, projectId, changes.map(change => change.actor.conversation_id));
      return ok(formatSchemaChanges(changes, visible));
    }
    case 'undo': {
      if (!command.confirmed) {
        const change = layer.readChange(command.changeId);
        if (change.undoneAt !== null) throw new SemanticLayerError('already_undone', '这批改动已经撤回过了');
        return ok(`将撤回：${schemaChangeText(SemanticSchemaChangeSummarySchema.parse(change.summary))}。标签、字段、文档上的标签与值和保存的筛选一起回到改动前。确认后加 --yes 执行。\n`);
      }
      return executeSchemaCliWork(runtime.db, projectId, command);
    }
    case 'list':
      return command.json ? json(schemaJson(layer.listTags(), layer.listProperties())) : ok(formatSchema(layer.listTags(), layer.listProperties()));
    case 'add-field': {
      const property = layer.defineProperty({
        name: command.name, valueType: command.valueType, options: command.options, allowSimilar: command.allowSimilar,
      });
      return ok(`已新建字段“${property.name}”。把它加到标签上：linnya schema set-fields 标签 --field ${shellQuote(property.name)} ...${projectOption(environment, projectId)}\n`);
    }
    case 'add-tag': {
      const tag = layer.defineTag({ name: command.name, fields: tagFields(command.fields, layer.listProperties()), allowSimilar: command.allowSimilar });
      return ok(`已新建标签 ${formatTagLine(tag, layer.listProperties())}\n`);
    }
    case 'set-fields': {
      const tag = layer.setTagFields(command.tag, tagFields(command.fields, layer.listProperties()));
      return ok(`已更新标签 ${formatTagLine(tag, layer.listProperties())}\n`);
    }
  }
}

function applyChange(layer: SqliteSemanticLayer, write: Parameters<SqliteSemanticLayer['setValues']>[0], change: PropsChange): SemanticObjectState {
  switch (change.action) {
    case 'tag': return layer.tagObject(write, change.tags);
    case 'untag': return layer.untagObject(write, change.tags);
    case 'restore': return layer.restoreObject(write, change.toRevision);
    case 'set': {
      const properties = layer.readObject(write.projectId,write.ref).fields.map(field => field.property);
      const patch: Record<string, unknown> = {};
      for (const [field, raw] of change.assignments) {
        const property = findWorkspaceDefinition(properties,field,'object');
        // 未知字段原样交给语义层，由它报错并列出可用字段。
        patch[field] = property ? coerceCliValue(property, raw) : raw;
      }
      return layer.setValues(write, patch);
    }
  }
}

/**
 * 每份文档都要给期望版本，避免覆盖用户刚在面板里做的修改。不给版本时在事务里试写一遍再回滚：
 * 校验与真实写入完全相同，输出当前版本和变化，并给出可直接执行的命令。批量写入全部成功才提交。
 */
function executeWrite(
  runtime: Runtime,
  projectId: string,
  argv: readonly string[],
  command: Extract<PropsCommand, { kind: 'write' }>,
  actor: () => ActionActor,
): BackendPluginCliResult {
  const { db, layer } = runtime;
  const targets = command.paths.map(path => ({ path, id: resolveDocument(db, projectId, path) }));
  const { revisions } = command;
  const run = () => targets.map((target, index) => {
    const before = layer.readObject(projectId, { kind: 'document', id: target.id });
    try {
      const after = applyChange(layer, { projectId, ref: before.ref, expectedRevision: revisions?.[index] ?? before.revision }, command.change);
      return { path: target.path, before, after };
    } catch (error) {
      if (error instanceof SemanticLayerError) throw new DocumentFailure(target.path, error);
      throw error;
    }
  });
  if (revisions) {
    const outcomes = withActionActor(actor(), () => createWorkspaceWriteTransaction(db, run)());
    const lines = outcomes.map(({ path, before, after }) =>
      `${path}  版本 ${before.revision} → ${after.revision}  ${describeChange(before, after)}`);
    return ok(fitLines([`已写入 ${outcomes.length} 份文档：`, ...lines], runtime.maxOutputCharacters, TRUNCATED));
  }
  const outcomes = previewInRolledBackTransaction(db, run);
  const lines = outcomes.map(({ path, before, after }) => `${path}  版本 ${before.revision}  ${describeChange(before, after)}`);
  const commandLine = ['linnya props', ...argv.map(shellQuote), '--rev', outcomes.map(item => item.before.revision).join(',')].join(' ')
    + projectOption(runtime.environment, projectId);
  // 可执行的命令放在最后且不截短；预览行在剩余预算内截。
  const preview = fitLines(['预览，未写入：', ...lines], Math.max(200, runtime.maxOutputCharacters - commandLine.length - 16), TRUNCATED);
  return ok(`${preview}确认后执行：\n${commandLine}\n`);
}

function executeProps(
  runtime: Runtime,
  projectId: string,
  argv: readonly string[],
  command: Exclude<PropsCommand, { kind: 'help' }>,
  actor: () => ActionActor,
): BackendPluginCliResult {
  if (command.kind === 'write') return executeWrite(runtime, projectId, argv, command, actor);
  const id = resolveDocument(runtime.db, projectId, command.path);
  try {
    const state = runtime.layer.readObject(projectId, { kind: 'document', id });
    return command.json ? json(objectJson(command.path, state, command.json)) : ok(formatObject(command.path, state));
  } catch (error) {
    if (error instanceof SemanticLayerError) throw new DocumentFailure(command.path, error);
    throw error;
  }
}

/**
 * `--save`：查询成功后存成项目概览的筛选。用户明确要求的直接固定，`--suggest` 进“Agent 建议”。
 * 用户要保存时，同名或同条件的 Agent 建议被固定并换成这次的条件；其余同条件不重复保存，同名不覆盖。
 */
function saveQuery(
  runtime: Runtime,
  projectId: string,
  conversationId: string | null,
  command: Extract<QueryCommand, { kind: 'query' }>,
  where: readonly SemanticQueryFilter[],
): string {
  if (!command.save) return '';
  const definition = savedFilterFromQuery({
    tags: command.tags, where, sort: command.sort, groupBy: command.groupBy,
    tagDefinitions: runtime.layer.listTags(), properties: runtime.layer.listProperties(),
  });
  const store = createSqliteSavedFilterStore(runtime.db);
  const existing = store.list(projectId);
  const key = projectSavedFilterConditionKey(definition);
  const nameKey = (name: string) => name.trim().toLocaleLowerCase();
  const sameName = existing.find(filter => nameKey(filter.name) === nameKey(command.save!.name));
  const same = existing.find(filter => projectSavedFilterConditionKey(filter.definition) === key);
  const layout = definition.layout.kind === 'board' ? '（看板）' : '';
  // 用户要保存时，之前留下的同名或同条件建议就是它：固定那一条，不再并排出现两个。
  const suggestion = !command.save.suggest
    ? [sameName, same].find(filter => filter !== undefined && filter.origin === 'agent' && !filter.pinned)
    : undefined;
  if (suggestion && (!sameName || sameName.id === suggestion.id)) {
    const pinned = store.update(projectId, suggestion.id, { name: command.save.name, definition, pinned: true });
    return `已把 Agent 建议“${suggestion.name}”固定为项目概览文件页的筛选“${pinned.name}”${layout}，条件按这次查询更新。`;
  }
  if (same) return `已有条件相同的筛选“${same.name}”，没有重复保存。`;
  if (sameName) return `已有同名筛选“${sameName.name}”，没有覆盖；换个名字，或直接沿用它。`;
  const saved = store.create({
    projectId, name: command.save.name, origin: 'agent', pinned: !command.save.suggest, conversationId, definition,
  });
  return command.save.suggest
    ? `已放进项目概览文件页的“Agent 建议”：“${saved.name}”${layout}。用户点“固定”后才出现在那一排，30 天没打开会自动清理。`
    : `已保存为项目概览文件页的筛选“${saved.name}”${layout}。`;
}

function executeQuery(
  runtime: Runtime,
  projectId: string,
  conversationId: string | null,
  command: Extract<QueryCommand, { kind: 'query' }>,
): BackendPluginCliResult {
  const tags = runtime.layer.listTags();
  const properties = runtime.layer.listProperties();
  const where = command.where.map(filter => coerceQueryFilter(filter, properties));
  const result = runSemanticQuery(runtime.db, {
    projectId,
    tags: command.tags,
    where,
    sort: command.sort,
    ...(command.groupBy ? { groupBy: command.groupBy } : {}),
    limit: command.limit,
  }, { tags, properties });
  const tagName = (id: string) => tags.find(tag => tag.id === id)?.name ?? id;
  const groupProperty = command.groupBy ? findProperty(properties, command.groupBy) : undefined;
  const groupLabel = (key: string | boolean | null) => key === null
    ? '（空）'
    : groupProperty ? displayValue(groupProperty, key) : String(key);
  const rows = result.rows.map(row => ({
    row,
    path: pathOf(runtime.db, row.documentId),
    // 与 props get 同序：按标签顺序与标签内字段顺序，共用字段只出现一次。
    values: [...new Set(row.tagIds.flatMap(id => tags.find(tag => tag.id === id)?.fields.map(field => field.propertyId) ?? []))]
      .flatMap(id => properties.filter(property => property.id === id && row.values[id] !== undefined)),
  }));
  const key = command.json;
  // 一页结果的同一键应当始终指向同一字段；先核对再保存筛选，以免失败后留下写入。
  if (key === 'name') assertDistinctFieldNames(rows.flatMap(row => row.values));
  const saved = saveQuery(runtime, projectId, conversationId, command, where);
  if (key) {
    return json({
      total: result.total, truncated: result.truncated,
      rows: rows.map(({ row, path, values }) => ({
        path, name: row.name, type: row.nodeType, revision: row.revision, tags: row.tagIds.map(tagName),
        values: fieldValuesJson(values, row.values, key),
      })),
      ...(result.groups ? { groups: result.groups.map(group => ({ key: groupLabel(group.key), count: group.count })) } : {}),
      ...(saved ? { saved } : {}),
    });
  }
  const header = result.truncated
    ? `共 ${result.total} 份，显示前 ${rows.length} 份（加大 --limit 或收紧条件）`
    : `共 ${result.total} 份`;
  const lines = [header, ...rows.map(({ row, path, values }) => [
    path,
    row.tagIds.length ? `[${row.tagIds.map(tagName).join('、')}]` : '',
    values.map(property => `${property.name}=${displayValue(property, row.values[property.id])}`).join(' · '),
  ].filter(Boolean).join('  '))];
  if (result.groups) {
    lines.push(`按“${command.groupBy}”分组：${result.groups.map(group => `${groupLabel(group.key)} ${group.count}`).join(' · ')}`);
  }
  // 保存结果放在第一行之后，截断时也不会丢。
  if (saved) lines.splice(1, 0, saved);
  return ok(fitLines(lines, runtime.maxOutputCharacters, TRUNCATED));
}

function executeLinks(runtime: Runtime, projectId: string, path: string, limit: number): BackendPluginCliResult {
  const { db } = runtime;
  const id = resolveDocument(db, projectId, path);
  const operations = createDocumentReferenceOperations(db, { read: documentId => readWorkspaceDocumentIdentity(db, documentId) });
  const backlinks = new Map<string, number>();
  for (const link of operations.listBacklinks(id)) backlinks.set(link.sourceDocumentId, (backlinks.get(link.sourceDocumentId) ?? 0) + 1);
  const references = operations.listReferences(id);
  const section = (title: string, items: readonly (readonly [string, number])[]) => [
    `${title}（${items.length}）：`,
    ...items.slice(0, limit).map(([documentId, count]) => `- ${pathOf(db, documentId)}${count > 1 ? `  ${count} 处` : ''}`),
    ...(items.length > limit ? [`…还有 ${items.length - limit} 份未列出`] : []),
  ];
  return ok(fitLines([
    path,
    ...section('引用它的文档', [...backlinks]),
    ...section('它引用的文档', references.map(item => [item.document.id, item.referenceCount] as const)),
  ], runtime.maxOutputCharacters, TRUNCATED));
}

function guarded(run: () => BackendPluginCliResult): BackendPluginCliResult {
  try {
    return run();
  } catch (error) {
    if (error instanceof DocumentFailure) return fail(1, formatSemanticError(error.cause, error.path));
    if (error instanceof SemanticLayerError) return fail(1, formatSemanticError(error));
    if (error instanceof CliFailure) return fail(1, error.message);
    throw error;
  }
}

function parse(command: SemanticCliCommand, argv: readonly string[]) {
  switch (command) {
    case 'schema': return parseSchemaCommand(argv);
    case 'props': return parsePropsCommand(argv);
    case 'query': return parseQueryCommand(argv);
    case 'links': return parseLinksCommand(argv);
  }
}

/** prepare 只解析参数；读写数据库在通过父 Shell 权限校验后才发生。写命令需要 Shell 写权限。 */
export function prepareSemanticCli(input: {
  readonly db: Database.Database;
  readonly schemaExecution?: SchemaCliExecution;
  readonly command: SemanticCliCommand;
  readonly argv: readonly string[];
  readonly environment: LinnyaCommandEnvironment;
  readonly maxOutputCharacters: number;
}): BackendPluginCliPreparation {
  const help = formatSharedCommandHelp(input.command, input.environment);
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(input.command, input.argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : '参数无效';
    return { status: 'completed', result: fail(2, `${reason}\n${help}`) };
  }
  if (parsed.kind === 'help') return { status: 'completed', result: ok(`${help}\n`) };
  const write = (parsed.kind === 'write' && parsed.revisions !== null)
    || (parsed.kind === 'query' && parsed.save !== null)
    || parsed.kind === 'add-field' || parsed.kind === 'add-tag' || parsed.kind === 'set-fields'
    || ((parsed.kind === 'manage' || parsed.kind === 'undo') && parsed.confirmed);
  const command = parsed;
  return {
    status: 'ready',
    plan: {
      access: access(write),
      async execute(context) {
        context.signal.throwIfAborted();
        const actor = () => actorFor(input.db, input.environment, context);
        const execution = input.schemaExecution;
        if (execution) {
          const dispatch = (work: SchemaCliWork) =>
            execution.cli(work, context.projectId ?? null, actor(), context.signal);
          if (command.kind === 'manage' && command.operation.op === 'change_property_type')
            return dispatch({ ...command, resolved: retypeOperation(command.operation), environment: input.environment });
          if (command.kind === 'undo' && command.confirmed && isSemanticRetypeChange(input.db, command.changeId))
            return dispatch(command);
        }
        // props 的无修订预览及选项预览都会试写后回滚，同样需要取得写锁。
        const needsWriter = write || command.kind === 'write'
          || (command.kind === 'manage' && command.operation.op === 'update_options');
        const run = (operation: () => BackendPluginCliResult) =>
          execution && needsWriter ? execution.write(operation, context.signal) : operation();
        const { db, environment, maxOutputCharacters } = input;
        const runtime: Runtime = { db, environment, maxOutputCharacters, layer: createHostSemanticLayer(db) };
        if (
          command.kind === 'list' || command.kind === 'add-field' || command.kind === 'add-tag' || command.kind === 'set-fields'
          || command.kind === 'manage' || command.kind === 'changes' || command.kind === 'undo'
        ) {
          // 标签与字段改动记下是谁做的（新建标签的来源、改动批次的执行者）。
          // 没有所属项目的对话只看到工作区级的定义与个数，不列任何项目里的文档、筛选或对话。
          return run(() => guarded(() => withActionActor(actor(), () => executeSchema(runtime, context.projectId ?? null, command))));
        }
        const { projectId } = context;
        if (!projectId) return fail(2, '当前对话没有所属项目。');
        return run(() => guarded(() => {
          switch (command.kind) {
            case 'get':
            case 'write':
              return executeProps(runtime, projectId, input.argv, command, actor);
            case 'query':
              return executeQuery(runtime, projectId, context.conversationId ?? null, command);
            case 'links':
              return executeLinks(runtime, projectId, command.path, command.limit);
          }
        }));
      },
    },
  };
}
