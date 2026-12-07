import type { BaseColumnTypeId } from '../../../shared/definitions/columnTypes';
import type {
  BaseColumnRole,
  BaseColumnOption,
} from '../../../shared/definitions/columnOperations';
interface Field {
  name: string;
  type: BaseColumnTypeId;
  role?: BaseColumnRole;
  options?: readonly BaseColumnOption[];
  target?: string;
}
interface View {
  name: string;
  type: 'grid' | 'gallery' | 'kanban';
  group?: string;
  review?: boolean;
  due?: string;
}
interface Table {
  name: string;
  fields: readonly Field[];
  views: readonly View[];
  example: string;
}
const field = (name: string, type: BaseColumnTypeId = 'text'): Field => ({ name, type });
const relation = (name: string, target: string): Field => ({ name, type: 'relation', target });
const grid = (name: string): View => ({ name, type: 'grid' });
function tasks(): Table {
  return {
    name: '任务',
    example: '核对第一份材料',
    fields: [
      field('标题'),
      {
        name: '状态',
        type: 'status',
        role: 'status',
        options: [
          { name: '待办', category: 'todo', color: 'gray' },
          { name: '进行中', category: 'doing', color: 'blue' },
          { name: '待审核', category: 'review', color: 'orange' },
          { name: '完成', category: 'done', color: 'green' },
          { name: '取消', category: 'canceled', color: 'red' },
        ],
      },
      { name: '负责人', type: 'assignee', role: 'assignee' },
      { name: '截止', type: 'date', role: 'due' },
      { name: '说明', type: 'text', role: 'instructions' },
    ],
    views: [
      grid('任务'),
      { name: '等我审核', type: 'grid', review: true },
      { name: '进度', type: 'kanban', group: '状态' },
    ],
  };
}
export const templates: Readonly<Record<'novel' | 'research', readonly Table[]>> = {
  novel: [
    {
      name: '人物',
      fields: [field('姓名'), field('人物简介'), field('肖像', 'image')],
      views: [{ name: '人物', type: 'gallery' }],
      example: '主角',
    },
    {
      name: '设定',
      fields: [field('设定名'), field('描述')],
      views: [grid('设定')],
      example: '故事背景',
    },
    {
      name: '章节',
      fields: [
        field('章节名'),
        { name: '卷', type: 'select', options: [{ name: '第一卷' }] },
        field('梗概'),
      ],
      views: [grid('章节'), { name: '分卷进度', type: 'kanban', group: '卷' }],
      example: '开篇',
    },
    {
      name: '人物变化',
      fields: [field('变化'), relation('关联人物', '人物'), relation('发生章节', '章节')],
      views: [grid('人物变化')],
      example: '第一次抉择',
    },
    tasks(),
  ],
  research: [
    {
      name: '研究对象',
      fields: [field('名称'), field('研究问题')],
      views: [grid('研究对象')],
      example: '示例课题',
    },
    {
      name: '信息源',
      fields: [
        field('名称'),
        field('地址', 'url'),
        field('查看周期', 'recurrence'),
        field('上次结果'),
      ],
      views: [grid('信息源'), { name: '待复核的来源', type: 'grid', due: '查看周期' }],
      example: '公开报告',
    },
    {
      name: '资料',
      fields: [field('标题'), relation('关联对象', '研究对象'), field('文档类型'), field('用途')],
      views: [grid('资料'), { name: '按研究对象', type: 'grid', group: '关联对象' }],
      example: '调研笔记',
    },
    {
      name: '判断',
      fields: [field('标题'), relation('依据', '资料'), field('结论')],
      views: [grid('判断')],
      example: '待验证假设',
    },
    {
      name: '成果',
      fields: [field('标题'), relation('支持资料', '资料')],
      views: [grid('成果')],
      example: '研究小结',
    },
    tasks(),
  ],
};
