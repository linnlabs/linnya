/**
 * 行动账本的公共合同：谁、在哪次运行里、改了哪份用户内容。
 *
 * 账本只存身份与版本引用，不复制正文；撤回与审阅仍由各文档 owner 执行。
 */

/** 执行者种类。系统维护（迁移、索引、清理）不入账，因此没有 system。 */
export type ActionActorKind = 'user' | 'run' | 'subrun' | 'plugin' | 'external' | 'automation';

/**
 * 入口在 Host 侧确定的执行者。owner 只拿到绑定了执行者的登记端口，
 * 不能在登记时改写或自报身份。
 */
export type ActionActor =
  | { readonly kind: 'user' }
  | { readonly kind: 'automation'; readonly run?: ActionRunActor }
  | { readonly kind: 'plugin'; readonly pluginId: string }
  | ActionExternalActor
  | ActionRunActor;

/**
 * 经外部控制桥（Linnya CLI）进来的改动。分不出调用方是人、脚本还是外部 Agent，只证明来自这个入口。
 * CLI 的工具调用由一次无模型运行执行，此时带上该运行身份，便于按对话和运行追溯。
 */
export interface ActionExternalActor {
  readonly kind: 'external';
  readonly run?: ActionRunActor;
}

/** Agent 运行。subrun 记录直接父运行，所有运行都记录用户这次请求的根运行。 */
export interface ActionRunActor {
  readonly kind: 'run' | 'subrun';
  readonly runId: string;
  readonly rootRunId: string;
  readonly parentRunId: string | null;
  readonly conversationId: string | null;
  readonly toolCallId: string | null;
}

/**
 * 当前入账的动作。`tag`、`untag`、`set_props` 由语义层登记（部分为 `properties`，版本引用是语义层的对象版本）。
 * 删除、移动、改名和关系由对应入口接入时扩展。
 */
export type ActionLedgerAction = 'create' | 'update' | 'tag' | 'untag' | 'set_props';

/**
 * coarse：Host 分发口按文档记的一条，只证明这次调用成功写入了这份文档。
 * fine：owner 在自己的提交事务里记的细账，可带部分、版本引用和摘要计数。
 */
export type ActionLedgerGranularity = 'coarse' | 'fine';

export interface ActionLedgerEntryInput {
  readonly projectId: string;
  readonly documentId: string;
  readonly documentType: string;
  readonly action: ActionLedgerAction;
  /** owner 定义的文档内部分身份，例如某一页或某组元素。 */
  readonly part?: string;
  /** owner 的版本引用；被文档历史清理后读取方按版本不存在处理。 */
  readonly beforeRef?: string;
  readonly afterRef?: string;
  /** 少量计数，例如改了几处；不放正文片段。 */
  readonly summary?: Readonly<Record<string, number>>;
  /** 作者与执行者不同时填写，例如用户接受运行 R 的建议时作者是 R。 */
  readonly authorRunId?: string;
}

/** 同一数据库连接上的同步写入；在 owner 事务里调用时随该事务提交或回滚。 */
export interface ActionLedgerRecorder {
  record(entry: ActionLedgerEntryInput): void;
}

export interface ActionLedgerChangeQuery {
  readonly projectId: string;
  /** 根运行：包含它的全部子运行。 */
  readonly rootRunId?: string;
  /** 对话：这个对话里全部运行的改动；只匹配发生在当前项目的记录。 */
  readonly conversationId?: string;
  /** 毫秒时间戳，含起点。 */
  readonly since?: number;
  /** 毫秒时间戳，不含终点。 */
  readonly until?: number;
  readonly limit: number;
}

/**
 * 同一执行者对同一文档的改动合成一项，按最近一次改动倒序。用户批准某次运行留下的改动按那次运行的根运行另成一项，
 * 不与用户自己的编辑合并。
 */
export interface ActionLedgerDocumentChange {
  readonly documentId: string;
  readonly documentType: string;
  readonly actorKind: ActionActorKind;
  readonly pluginId: string | null;
  readonly runId: string | null;
  readonly rootRunId: string | null;
  readonly parentRunId: string | null;
  readonly conversationId: string | null;
  /** 执行这次运行的 Agent（注册表 ID）；用户、插件和没有 Agent 的运行为 null。 */
  readonly agentId: string | null;
  /** 根运行的 Agent，见 {@link ActionRunAgents}。 */
  readonly rootAgentId: string | null;
  /** 外部入口发起这次根运行时调用方自报的名称，见 {@link RUN_EXTERNAL_SENDER_METADATA_KEY}；没报或不是外部发起为 null。 */
  readonly externalExecutor: string | null;
  readonly actions: readonly ActionLedgerAction[];
  readonly entryCount: number;
  readonly granularity: ActionLedgerGranularity | 'mixed';
  readonly firstRecordedAt: number;
  readonly lastRecordedAt: number;
}

export interface ActionLedgerChangeList {
  readonly changes: readonly ActionLedgerDocumentChange[];
  /** 超出 limit 时为 true；调用方必须明说结果不完整。 */
  readonly truncated: boolean;
}

export const ACTION_LEDGER_MAX_QUERY_LIMIT = 200;

/** 一份文档在账本里的首尾两条：谁新建的，最近一次是谁改的。 */
export interface ActionLedgerDocumentSummary {
  readonly documentId: string;
  /** 账本里最早的一条是新建时给出；文档早于账本或新建没有入账时为 null。 */
  readonly creator: {
    readonly actorKind: ActionActorKind;
    readonly pluginId: string | null;
    /** 新建发生在别的项目（文档后来转入）时为 null，与按运行查询的可见规则一致。 */
    readonly conversationId: string | null;
    readonly agentId: string | null;
    readonly rootAgentId: string | null;
    readonly externalExecutor: string | null;
  } | null;
  readonly last: {
    readonly actorKind: ActionActorKind;
    readonly pluginId: string | null;
    readonly agentId: string | null;
    readonly rootAgentId: string | null;
    readonly externalExecutor: string | null;
    readonly recordedAt: number;
  };
}

/**
 * 登记到某个版本引用（`afterRef`）的执行者，供文档历史说出这一版是谁改的。
 * 插件与对话身份只在改动发生在文档当前项目时给出，与按运行查询同一可见规则。
 */
export interface ActionLedgerVersionActor {
  readonly actorKind: ActionActorKind;
  readonly pluginId: string | null;
  readonly conversationId: string | null;
  readonly agentId: string | null;
  readonly rootAgentId: string | null;
  readonly externalExecutor: string | null;
}

/**
 * 运行执行者的两个 Agent（注册表 ID），登记时由账本按运行记录查出，owner 与调用方都不能提供。
 *
 * - `agentId`：执行这次运行的 Agent。子运行时是子 Agent，它没有面向用户的名字。
 * - `rootAgentId`：用户这次请求的根运行的 Agent，也就是发起子任务的 Agent；主运行时与 `agentId` 相同。
 *
 * 对话删除会级联删掉运行记录，所以登记时就把两者存进账本，之后读取不再查运行记录。
 * 查不到运行记录（没有运行表的装配、无模型的 CLI 运行没有 Agent）时为 null。
 */
/**
 * 运行登记元数据里保存外部发件人的键（`{ entry, name? }`）。外部控制入口发起运行时由对话流程写入，
 * 账本登记时读根运行的这一项，把调用方自报的名称存进 `external_executor`；只给项目的 CLI 工具调用找可续用的会话时，
 * 也读会话里最早一次根运行的这一项，按创建者把各家的调用分进各自的会话。
 * 名称只用于显示“是谁经命令行改的”，Host 核实不了，任何权限判断都不读它。
 */
export const RUN_EXTERNAL_SENDER_METADATA_KEY = 'externalSender';

export interface ActionRunAgents {
  readonly agentId: string | null;
  readonly rootAgentId: string | null;
}

export type RecordLedgerAction = ActionLedgerAction | 'move' | 'trash' | 'restore' | 'revoke_claim';
/** documentId 指向容器，记录和同 ID 文档各自保有独立账目。 */
export interface ActionLedgerRecordEntry extends Omit<ActionLedgerEntryInput,'action'> {
  readonly recordId: string;
  readonly fieldIds?: readonly string[];
  readonly action: RecordLedgerAction;
}
export interface ObjectActionEntry {
  readonly entryId: number;
  readonly fieldIds: readonly string[];
  readonly recordedAt: number;
  readonly actorKind: ActionActorKind;
  readonly action: RecordLedgerAction;
  readonly runId: string | null;
  readonly conversationId: string | null;
  readonly pluginId: string | null;
  /** 运行执行者的 Agent、根运行 Agent 与外部调用方自报名称；与运行身份一样，转移项目后对新项目隐藏。 */
  readonly agentId: string | null;
  readonly rootAgentId: string | null;
  readonly externalExecutor: string | null;
  readonly part: string | null;
  readonly beforeRef: string | null;
  readonly afterRef: string | null;
}
