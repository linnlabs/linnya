import type { BackendPluginCliResult } from '@plugin/backend/pluginCli';

const usage = `linnya-base — 在当前 App 的已授权项目中操作多维表格
TABLE 用表的节点 ID 或 workspace:/ 路径。字段、视图和行都用稳定 ID。数据命令成功时从 JSON 的 result 取结果，失败时看 code 和 message。先用 read structure 查看字段绑定、视图和布局 revision；read rows 和 read row 返回行 version。以下每行以 linnya-base 开头。

read structure TABLE
read rows TABLE [--view VIEW] [--start 0 | --cursor TOKEN] [--limit 50]
read row TABLE ROW
省略 --view 使用第一个视图，无视图时按手动顺序取所有绑定列。下一页原样传回 nextCursor，null 是末页。更改表、筛选或排序后从行号重新读。read row 返回 positionKey。

structure view-add TABLE 布局revision --file conversation:/view.json
structure view-update TABLE VIEW 布局revision --file conversation:/patch.json
structure view-delete TABLE VIEW 布局revision
view.json 示例：{"id":"quotes","name":"报价","type":"grid","visibleColumns":[{"columnId":"price","width":160}],"filter":{"match":"all","conditions":[{"field":"vendor","op":"eq","value":"甲"}]},"order":{"hasSort":true,"sorts":[{"columnId":"price","direction":"desc"}]},"group":null,"rowHeight":36}
patch.json 只写修改项，例如 {"name":"待复核","rowHeight":56}。列宽最小 64，行高 36/56/88。布局类型 grid/kanban/gallery。group 可写 {"columnId":"stage"}，日期可加 dateUnit day/week/month。隐藏列从 visibleColumns 移除。手动排序用 {"hasSort":false,"sorts":[]}。当前行查询支持标量 eq 合取和一个基础标量排序键（text/url/number/date/checkbox），方向 asc/desc。

write add TABLE --file conversation:/cells.json
write set TABLE ROW 行version FIELD JSON值
write delete TABLE ROW 行version
write move TABLE ROW 行version 新位置键
write batch TABLE --file conversation:/rows.json [--mode auto|atomic|chunked]
cells.json 示例：{"vendor":"甲","price":12.5}。数字与布尔值使用 JSON 原类型，文本使用双引号，null 清格。单选和状态用选项 ID，多选用 ID 列表。日期用 YYYY-MM-DD，时刻带时区。
关系列用 {"kind":"relation","targets":[{"kind":"document","id":"目标ID"}]}（亦可引用 record）；图片用 {"kind":"assets","assetIds":["图片ID"],"selectedAssetId":null}；执行者用 {"kind":"actor","actor":{"kind":"external"}} 或带 id 的 user/agent；周期用 {"kind":"schedule","schedule":{"kind":"daily","time":"09:00"},"nextAt":null}，亦支持 weekdays、weekly（weekdays 为升序 1–7）、monthly（day 为 1–28 或 last），不重复时 schedule 为 null。
rows.json 是操作数组，例如 [{"op":"add","cells":{"price":12}},{"op":"add","cells":{"price":8}}]。已有行可写 {"op":"set","rowId":"行ID","revision":1,"cells":{"price":10}}、{"op":"delete","rowId":"行ID","revision":1} 或 {"op":"move","rowId":"行ID","revision":1,"positionKey":"0000000005"}。新增默认追加，也可指定 positionKey。位置键为非空字符串，按字节顺序排列，同键按行 ID 排。
auto 在 1–500 项时整批提交，超过 500 项分批。atomic 超过 500 项会拒绝整批。chunked 每批最多 50 项，批间至少 5 毫秒。一批中任一项失败整批回滚；分批失败保留前面已提交的批次。失败回执的 committed 为已提交项数，failedIndex 和 firstUncommitted 从 0 起算。firstUncommitted 为数字时，修正后从该下标重送。若为 null，先核对结果；宿主未确认这一批的提交状态。版本冲突先重读行。移动只更新行序，回执中的行内容版本可保持原值。单批成功回执按文件顺序返回 ID 和版本，大批量返回计数，可按视图读回。
`;
export function baseCliUsage(argv: readonly string[]): BackendPluginCliResult {
  const help = argv.length === 0 || (argv.length === 1 && argv[0] === '--help');
  return {
    exitCode: help ? 0 : 2,
    stdout: help ? usage : '',
    stderr: help ? '' : '请在当前 App 的项目会话中运行数据命令；linnya-base --help 可查看用法。\n',
  };
}
