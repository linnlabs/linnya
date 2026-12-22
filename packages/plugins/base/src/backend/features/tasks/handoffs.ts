import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { SemanticTargetSchema } from '@app/schemas/semantic-field-values';
import { z } from 'zod';
import type { TaskAction } from './actions';
import { cliAuthorLabel, noteAuthor } from './noteAuthor';
import { TaskFailure } from './functions/resolveTaskBindings';
import { mainLine, type TaskCaller } from './functions/taskRules';

/** 领取和交付可跨运行重试。保存原始业务回执，避免再次领取时误读后来的交付物或退回意见。 */
export const handoffMigration: PluginMigrationDefinition = {
  version: 4,
  description: 'Task handoff receipts',
  up(db) {
    db.exec(`CREATE TABLE base_task_handoffs (
  table_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL, intent TEXT NOT NULL, row_id TEXT NOT NULL,
  from_version INTEGER NOT NULL, version INTEGER NOT NULL, action TEXT NOT NULL,
  note TEXT NOT NULL, receipt_json TEXT NOT NULL, PRIMARY KEY(table_id,conversation_id,intent)
); CREATE INDEX base_task_handoffs_row ON base_task_handoffs(table_id,row_id,action,version DESC)`);
  },
};
const edge = z.object({
  target: SemanticTargetSchema,
  state: z.enum(['active', 'in_trash', 'dangling', 'hidden', 'tag_mismatch']),
  // 活动目标的可读信息（见 handoffTargets.ts）。2026-12-10 之前保存的回执没有这些键，重放时照旧只给身份。
  sourceKey: z.string().optional(),
  title: z.string().optional(),
  locator: z.string().optional(),
  table: z.object({ id: z.string(), name: z.string(), locator: z.string().optional() }).optional(),
  fields: z.record(z.string(), z.string()).optional(),
});
const receipt = z.object({
  /** 执行这次交接的受管 Agent，界面据此显示“谁在做、谁交付”。 */
  agentId: z.string().optional(),
  /** 外部执行者自报的名称，只用于显示。外部命令由宿主会话代跑，按 agentId 取名会得到宿主 Agent 的名字。 */
  executorName: z.string().optional(),
  /** 由外部入口执行。没有自报名称时靠它认出是外部 Agent，不会退回去找宿主 Agent 的名字。 */
  external: z.literal(true).optional(),
  /** 执行这次交接的执行线（见 taskRules 的 executionLine）。2026-12-10 之前的回执没有，按主 Agent 算。 */
  line: z.string().optional(),
  rowId: z.string(),
  version: z.number(),
  action: z.enum(['claim', 'submit', 'release', 'takeover']),
  note: z.string(),
  inputs: z.array(edge),
  outputs: z.array(edge),
  authorLabel: z.string().nullable().optional(),
  releaseNoteAuthor: noteAuthor.optional(),
  returnNoteAuthor: noteAuthor.optional(),
  returnNote: z.string().nullable(),
  releaseNote: z.string().optional(),
});
export type HandoffReceipt = z.input<typeof receipt>;
/** 首次提交与重放都从同一份原始交接事实生成命令行回执。 */
export function handoffReply(receipt: HandoffReceipt, conversation: string) {
  const { returnNoteAuthor, releaseNoteAuthor, authorLabel, ...result } = receipt;
  return {
    ...result,
    ...(result.note && { authorLabel: authorLabel ?? conversation }),
    ...(releaseNoteAuthor && { releaseNoteAuthorLabel: cliAuthorLabel(releaseNoteAuthor) }),
    ...(returnNoteAuthor && { returnNoteAuthorLabel: cliAuthorLabel(returnNoteAuthor) }),
  };
}
const previous = z.object({ from_version: z.number(), receipt_json: z.string() });
export function replayHandoff(
  db: PluginSqliteDatabasePort,
  table: string,
  conversation: string,
  line: string,
  request: TaskAction
) {
  const raw = db
    .prepare(
      'SELECT from_version,receipt_json FROM base_task_handoffs WHERE table_id=? AND conversation_id=? AND intent=?'
    )
    .get(table, conversation, request.key);
  if (!raw) return null;
  const stored = previous.parse(raw),
    result = receipt.parse(JSON.parse(stored.receipt_json));
  if (
    request.rowId !== result.rowId ||
    request.revision !== stored.from_version ||
    request.action !== result.action ||
    request.note !== result.note
  )
    throw new TaskFailure('idempotency_conflict', '当前对话已将此幂等键用于其他任务操作。');
  // 幂等键按对话保存，并行的子 Agent 容易用出同一个键（如 claim-行ID-版本）。
  // 不核对执行线，后来的子 Agent 会拿到前一个的领取回执，以为自己领到了。
  if ((result.line ?? mainLine) !== line)
    throw new TaskFailure(
      'idempotency_conflict',
      '当前对话中的其他 Agent 已使用此幂等键操作此任务。请更换幂等键后重试，以获取当前任务状态。'
    );
  return result;
}

const lastAction = z.object({
  conversation: z.string(),
  authorLabel: z.string().nullable(),
  action: receipt.shape.action,
  note: z.string(),
});
/** 只看最近的交接。按 release 筛选会把几轮前的旧说明带到本次领取。 */
export function lastHandoff(db: PluginSqliteDatabasePort, table: string, row: string) {
  const raw = db
    .prepare(
      `SELECT conversation_id AS conversation, action, note,
      json_extract(receipt_json,'$.authorLabel') AS authorLabel FROM base_task_handoffs
    WHERE table_id=? AND row_id=? ORDER BY version DESC, rowid DESC LIMIT 1`
    )
    .get(table, row);
  return raw === undefined ? null : lastAction.parse(raw);
}

/** 一次交接由谁执行：受管 Agent 给登记 ID，外部执行者给自报名称。都没有的是早期回执，界面只显示对话。 */
const executor = z.object({
  agentId: z.string().nullable(),
  executorName: z.string().nullable(),
  external: z.literal(1).nullable().transform(flag => flag !== null),
});
export type HandoffExecutor = z.infer<typeof executor>;
/** 外部命令的 agentId 是代跑会话的宿主 Agent，不是干活的一方，不能存成执行者。 */
export function handoffIdentity(caller: Exclude<TaskCaller, { kind: 'user' }>) {
  if (caller.kind === 'external')
    return { external: true as const, ...(caller.executorName ? { executorName: caller.executorName } : {}) };
  return caller.agentId ? { agentId: caller.agentId } : {};
}
const holderRow = executor.extend({
  line: z.string(),
  at: z.number().nullable(),
});
/**
 * 当前领取在对话里由哪条执行线持有：本对话对这一行最近的领取或接手。
 * 同一版本上先领取后接手时按写入顺序取后者。
 */
export function createHolderReader(db: PluginSqliteDatabasePort, table: string) {
  const statement = db.prepare(
    `SELECT coalesce(json_extract(receipt_json,'$.line'),'${mainLine}') AS line,
      json_extract(receipt_json,'$.agentId') AS agentId,
      json_extract(receipt_json,'$.executorName') AS executorName,
      json_extract(receipt_json,'$.external') AS external, created_at AS at
    FROM base_task_handoffs WHERE table_id=? AND row_id=? AND conversation_id=? AND action IN ('claim','takeover')
    ORDER BY version DESC, rowid DESC LIMIT 1`
  );
  return (rowId: string, conversation: string) => {
    const raw = statement.get(table, rowId, conversation);
    return raw === undefined ? null : holderRow.parse(raw);
  };
}

const executorOf = (alias: string) =>
  `json_object('agentId',json_extract(${alias}.receipt_json,'$.agentId'),'executorName',json_extract(${alias}.receipt_json,'$.executorName'),
    'external',json_extract(${alias}.receipt_json,'$.external'))`;
const storedExecutor = z.string().transform(value => executor.parse(JSON.parse(value)));
const deliveryRow = z.object({
  outputs: z.string().transform(value => z.array(edge).parse(JSON.parse(value))),
  conversationId: z.string(),
  submitter: storedExecutor,
  holder: storedExecutor.nullable(),
  at: z.number().nullable(),
});
/**
 * 这一行最近一次交付：交付的对话、执行者和交付时刻。
 * 同一对话可以由一方领取、另一方交付，所以先认交付回执自己的身份；没有记录身份的交付取当时的持有者。
 */
export function createDeliveryReader(db: PluginSqliteDatabasePort, table: string) {
  const statement = db.prepare(
    `SELECT s.conversation_id AS conversationId, s.created_at AS at, json_extract(s.receipt_json,'$.outputs') AS outputs,
      ${executorOf('s')} AS submitter,
      (SELECT ${executorOf('c')} FROM base_task_handoffs c
        WHERE c.table_id=s.table_id AND c.row_id=s.row_id AND c.conversation_id=s.conversation_id
          AND c.action IN ('claim','takeover') AND c.version<=s.version
        ORDER BY c.version DESC, c.rowid DESC LIMIT 1) AS holder
    FROM base_task_handoffs s WHERE s.table_id=? AND s.row_id=? AND s.action='submit'
    ORDER BY s.version DESC LIMIT 1`
  );
  return (rowId: string) => {
    const raw = statement.get(table, rowId);
    if (raw === undefined) return null;
    const { submitter, holder, ...delivery } = deliveryRow.parse(raw);
    const recorded = submitter.agentId !== null || submitter.executorName !== null || submitter.external;
    return { ...delivery, executor: recorded ? submitter : holder };
  };
}
export function saveHandoff(
  db: PluginSqliteDatabasePort,
  table: string,
  conversation: string,
  request: TaskAction,
  result: HandoffReceipt,
  /** 领取前的状态选项，只存不回给 Agent：回执 schema 不含它，重放时自然去掉。 */
  claimedFrom?: string
) {
  db.prepare(
    'INSERT INTO base_task_handoffs(table_id,conversation_id,intent,row_id,from_version,version,action,note,receipt_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
  ).run(
    table,
    conversation,
    request.key,
    request.rowId,
    request.revision,
    result.version,
    result.action,
    result.note,
    JSON.stringify(claimedFrom === undefined ? result : { ...result, claimedFrom }),
    Date.now()
  );
}

/**
 * 这一行最近一次领取前的状态选项。释放、放回待办、退回都据此回到原来的待办选项。
 * 宿主直接建立的领取、本功能之前的领取都没有记录，返回 null，由规则退到待办类别第一项。
 */
export function readClaimedFrom(db: DocumentTypeBackendReadDatabase, table: string, rowId: string) {
  const raw = db
    .prepare(
      `SELECT json_extract(receipt_json,'$.claimedFrom') AS claimedFrom FROM base_task_handoffs
      WHERE table_id=? AND row_id=? AND action='claim' ORDER BY version DESC, rowid DESC LIMIT 1`
    )
    .get(table, rowId);
  return raw === undefined
    ? null
    : z.object({ claimedFrom: z.string().nullable() }).parse(raw).claimedFrom;
}
const latestSubmission = `FROM json_each(?) page JOIN base_task_handoffs h
  ON h.table_id=? AND h.row_id=page.value AND h.action='submit' AND h.version=(SELECT max(s.version)
  FROM base_task_handoffs s WHERE s.table_id=h.table_id AND s.row_id=h.row_id AND s.action='submit')`;

// 只在总览读交付目标。其他入口只需说明，不应顺带解析整份回执中的引用和字段。
const submission = z.object({
  rowId: z.string(), note: z.string(), at: z.number().nullable(), outputs: deliveryRow.shape.outputs,
});
export function latestSubmissions(db: PluginSqliteDatabasePort, table: string, ids: readonly string[]) {
  const rows = db.prepare(`SELECT h.row_id AS rowId, h.note, h.created_at AS at,
    json_extract(h.receipt_json,'$.outputs') AS outputs ${latestSubmission}`)
    .all(JSON.stringify(ids), table).map(raw => submission.parse(raw));
  return new Map(rows.map(row => [row.rowId, row]));
}

export function submissionNotes(
  db: PluginSqliteDatabasePort,
  table: string,
  ids: readonly string[]
) {
  const rows = db
    .prepare(
      `SELECT h.row_id AS rowId,h.note,
        json_extract(h.receipt_json,'$.authorLabel') AS authorLabel, h.conversation_id AS authorConversationId ${latestSubmission}`
    )
    .all(JSON.stringify(ids), table);
  return new Map(
    rows.map(raw => {
      const row = noteAuthor.extend({ rowId: z.string(), note: z.string() }).parse(raw);
      return [row.rowId, row];
    })
  );
}
