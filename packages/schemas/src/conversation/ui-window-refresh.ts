import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema } from '../scalar-schemas';

export const CONVERSATION_UI_WINDOW_MAX_ROWS = 320;

/** 当前窗口后台同步；边界来自已接纳的 durable rows，不表达滚动或 run 控制命令。 */
/** 逗号分隔的列表查询参数；缺省或空串都是空列表。 */
const commaSeparatedList = z.string().optional().transform(value => (
  value ? value.split(',').map(item => item.trim()).filter(item => item.length > 0) : []
));

/**
 * 按“收起的轮次”读取窗口：正常结束且有最终回答的轮次，过程行（思考、叙述、工具调用等）不进窗口，
 * 窗口容量只算看得见的行，一轮有几百上千步也能在窗口里放下它的一问一答。
 *
 * 哪些轮次要完整读取（用户点开的、仍在进行的）和哪些工具结果算交付成果留在外面，由界面声明：
 * 展开状态只存在于界面，工具的呈现方式由界面的工具注册表决定。不带 `collapse` 时照旧返回全部行。
 */
export const ConversationUiWindowCollapseQueryShape = {
  collapse: z.literal('true').optional(),
  full_turns: commaSeparatedList,
  kept_tools: commaSeparatedList,
};

export interface ConversationUiWindowCollapseScope {
  /** 完整读取的轮次，用开启它的用户消息 ID 表示。 */
  readonly fullTurnIds: readonly string[];
  /** 结果本身是交付成果的工具名；它们的调用留在外面。 */
  readonly keptToolNames: readonly string[];
}

export function readConversationUiWindowCollapseScope(query: {
  readonly collapse?: 'true';
  readonly full_turns: readonly string[];
  readonly kept_tools: readonly string[];
}): ConversationUiWindowCollapseScope | undefined {
  return query.collapse === 'true'
    ? { fullTurnIds: query.full_turns, keptToolNames: query.kept_tools }
    : undefined;
}

export const ConversationUiWindowRefreshQuerySchema = z.object({
  ...ConversationUiWindowCollapseQueryShape,
  known_revision: z.coerce.number().int().nonnegative(),
  first_sort_seq: z.coerce.number().int().nonnegative(),
  last_sort_seq: z.coerce.number().int().nonnegative(),
  follow_tail: z.enum(['true', 'false']).transform(value => value === 'true'),
  /** 界面改了收起范围（点开或收起一轮）：revision 没变也要按新范围重读。 */
  scope_changed: z.literal('true').optional().transform(value => value === 'true'),
}).strict().refine(value => value.first_sort_seq <= value.last_sort_seq, {
  message: 'Window start must not follow its end',
});

/** 一次刷新针对的窗口边界；收起范围单独给出。 */
export interface ConversationUiWindowRefreshRange {
  readonly known_revision: number;
  readonly first_sort_seq: number;
  readonly last_sort_seq: number;
  readonly follow_tail: boolean;
  readonly scope_changed?: boolean;
}

export const ConversationUiWindowUnchangedSchema = z.object({
  success: z.literal(true),
  status: z.literal('unchanged'),
  conversation_id: NonEmptyStringSchema,
  revision: NonNegativeIntegerSchema,
}).strict();

export type ConversationUiWindowUnchanged = z.infer<typeof ConversationUiWindowUnchangedSchema>;
