import { atQueryTime } from '../../../shared/features/rowWindow/filter';
import type { BaseLayout } from '../../../shared/features/baseDocument/layout';
import type {
  BaseRowQuery,
  BaseRowWindow,
  BaseRowWindowSource,
} from '../../../shared/definitions/rowWindow';
import { viewProjection } from '../../../shared/features/baseDocument/viewProjection';
import { DEFAULT_BLOCK_SIZE } from '../grid';
import { createBaseRendererRowSource } from '../rowWindowTransport';
import { gridColumns } from './gridColumns';

type TableView = BaseLayout['views'][number];
type OpenedLayout = BaseLayout & { taskTable?: boolean; taskTarget?: { projectId: string; statusId: string } };

/** 打开表格时预读的首屏：默认视图的行数与第一块行，只供这次打开挂载的页面取用一次。 */
export interface FirstWindow {
  readonly key: string;
  readonly asOf: number;
  readonly limit: number;
  readonly columnIds: readonly string[];
  readonly count: number;
  readonly page: BaseRowWindow;
}

export function tableTaskKey(documentId: string, layout: OpenedLayout): string | undefined {
  return layout.taskTable ? JSON.stringify([documentId, layout.taskTarget]) : undefined;
}

/** 行窗口的身份只由视图和实际查询决定；保存布局推进的修订号不在其中。 */
export function rowQueryKey(documentId: string, view: TableView | undefined, taskKey: string | undefined) {
  return JSON.stringify([documentId, view?.id, view?.filter, view?.order.sorts ?? [], view?.group, taskKey]);
}

export function viewRowQuery(documentId: string, view: TableView | undefined, asOf: number): BaseRowQuery {
  return {
    asOf,
    containerId: documentId,
    sorts: view?.order.sorts ?? [],
    groupDateUnit: view?.group?.dateUnit,
    groupOrder: view?.group?.order,
    filter: atQueryTime(view?.filter, asOf),
  };
}

/**
 * 宿主在 open 完成后才换上新页面。页面挂载后再取数，第一帧只有表头和“共 0 条记录”，下一帧行才出现。
 * 这里在 open 阶段读好行数和第一块，页面第一次取数直接拿到结果，换页的第一帧就是完整的表。
 * 分组、看板和画廊按组或卡片取数，取数形状要等挂载后的尺寸才能确定，不在这里预读。
 */
export async function readFirstWindow(
  documentId: string,
  layout: OpenedLayout
): Promise<FirstWindow | undefined> {
  const { view, columns } = viewProjection(layout);
  if (view && (view.type !== 'grid' || view.group)) return;
  const asOf = Date.now();
  const query = viewRowQuery(documentId, view, asOf);
  const columnIds = gridColumns(layout, columns, view).columns.map(column => column.id);
  const transport = createBaseRendererRowSource();
  try {
    const [count, page] = await Promise.all([
      transport.count(query),
      transport.readWindow({
        ...query,
        columnIds,
        window: { kind: 'range', start: 0, limit: DEFAULT_BLOCK_SIZE },
      }),
    ]);
    return {
      key: rowQueryKey(documentId, view, tableTaskKey(documentId, layout)),
      asOf,
      limit: DEFAULT_BLOCK_SIZE,
      columnIds,
      count,
      page,
    };
  } catch {
    // 预读只为省掉空的一帧。读取失败不能挡住打开，页面挂载后照常取数，并在表内报告错误。
    return;
  }
}

/** 页面第一次读行数和第一块时交出预读结果，之后的读取都走原数据源。 */
export function servingFirstWindow(
  transport: BaseRowWindowSource,
  first: FirstWindow
): BaseRowWindowSource {
  let count: number | undefined = first.count;
  let page: BaseRowWindow | undefined = first.page;
  return {
    ...transport,
    count(query) {
      if (count === undefined) {
        // 空窗口不会请求行块。再次计数已经是新一轮刷新，不能把上次未消费的首块配给新行数。
        page = undefined;
        return transport.count(query);
      }
      const value = count;
      count = undefined;
      return Promise.resolve(value);
    },
    readWindow(request) {
      const { window } = request;
      // 网格只按可见列取数，预读包含视图全部列，多出的列不影响缓存。
      if (
        !page ||
        request.group ||
        window.kind !== 'range' ||
        window.start !== 0 ||
        window.limit !== first.limit ||
        !request.columnIds.every(id => first.columnIds.includes(id))
      )
        return transport.readWindow(request);
      const value = page;
      page = undefined;
      return Promise.resolve(value);
    },
  };
}
