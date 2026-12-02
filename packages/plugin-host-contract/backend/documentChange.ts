/**
 * 插件改了一份用户文档：登记进 Host 的行动账本（细账），项目概览的“最近修改”和按运行查改动据此说出是谁改的。
 * 只给文档、部分、版本引用、计数与作者运行，执行者和项目由 Host 按入口绑定，插件不能自报；
 * 账本不做撤回与审阅，它们仍归插件。命令（`BackendPluginCliExecutionContext`）与界面请求
 * （`BackendPluginRendererContext`）两个入口给的是同一种登记口。
 */
export interface BackendPluginDocumentChange {
  readonly documentId: string;
  /** 文档类型（工作区节点的类型），读取方据此把改动交回对应 owner 的审阅或历史。 */
  readonly documentType: string;
  readonly action: 'create' | 'update';
  /** 插件定义的文档内部分身份，例如某一页；整份文档时省略。 */
  readonly part?: string;
  /** 插件自己的版本引用。 */
  readonly beforeRef?: string;
  readonly afterRef?: string;
  /** 少量计数，例如加了几张卡；不放正文片段。 */
  readonly summary?: Readonly<Record<string, number>>;
  /**
   * 改动的作者是另一次运行时填写，例如用户批准运行 R 留下的待确认批次：执行者是用户，作者是 R。
   * 只填插件自己记下的发起运行，不能填调用方传进来的编号。
   */
  readonly authorRunId?: string;
}

/**
 * 同步写入插件拿到的同一个数据库连接，随插件事务提交或回滚：要在提交事务内、确有改动时调用，
 * 账本写不进去时抛错，整批回滚。
 */
export type BackendPluginDocumentChangeRecorder = (change: BackendPluginDocumentChange) => void;
