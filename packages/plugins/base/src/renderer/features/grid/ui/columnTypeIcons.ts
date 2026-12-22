import type { BaseColumnTypeId, BaseTaskColumnType } from '@plugin/base/shared';
import {
  BookIcon,
  CalendarIcon,
  ChartBarIcon,
  CheckmarkIcon,
  ChevronCircleIcon,
  ClockIcon,
  DocumentArrowIcon,
  DocumentIcon,
  DocumentTextIcon,
  ExternalLinkIcon,
  HistoryIcon,
  ImageIcon,
  LinkIcon,
  NumberSymbolIcon,
  NumberedListIcon,
  PersonIcon,
  ProgressCircleIcon,
  RefreshIcon,
  ShieldCheckmarkIcon,
  TagIcon,
  TextIcon,
  TimelineIcon,
} from '@linnya/renderer-ui/icons';
import { defineComponent, h, type Component } from 'vue';
import CurrencyIcon from '../../../icon/CurrencyIcon.vue';
import MailIcon from '../../../icon/MailIcon.vue';
import PaletteIcon from '../../../icon/PaletteIcon.vue';
import PercentIcon from '../../../icon/PercentIcon.vue';
import PhoneIcon from '../../../icon/PhoneIcon.vue';
import StarIcon from '../../../icon/StarIcon.vue';

/** 状态列用半满的进度圈；选择菜单的图标槽只收组件、不带参数，所以把参数固定在这里。 */
const StatusColumnIcon = defineComponent({
  name: 'BaseStatusColumnIcon',
  render: () => h(ProgressCircleIcon, { progress: 'half' }),
});

/** 每种列类型的图标。列头、记录详情、新建列和改类型的选择器都从这里取，保证同一类型处处同一个图标。 */
export const COLUMN_TYPE_ICONS: Readonly<Record<BaseColumnTypeId, Component>> = {
  text: TextIcon,
  number: NumberSymbolIcon,
  date: CalendarIcon,
  datetime: ClockIcon,
  checkbox: CheckmarkIcon,
  select: ChevronCircleIcon,
  multi_select: TagIcon,
  url: ExternalLinkIcon,
  status: StatusColumnIcon,
  relation: LinkIcon,
  image: ImageIcon,
  file: DocumentIcon,
  assignee: PersonIcon,
  recurrence: RefreshIcon,
  currency: CurrencyIcon,
  percent: PercentIcon,
  phone: PhoneIcon,
  email: MailIcon,
  rating: StarIcon,
  autonumber: NumberedListIcon,
  color: PaletteIcon,
  created_time: ClockIcon,
  modified_time: HistoryIcon,
  modified_by: PersonIcon,
};

/**
 * 任务列的图标。任务列在布局里仍是状态、人员、单选、日期等显示类型，图标按用途另取，
 * 让人一眼认出哪些列参与 Agent 的领取和交付；任务状态与普通状态共用进度圈，靠强调色区分。
 */
export const TASK_COLUMN_ICONS: Readonly<Record<BaseTaskColumnType, Component>> = {
  task_status: StatusColumnIcon,
  task_assignee: PersonIcon,
  task_priority: ChartBarIcon,
  task_due: CalendarIcon,
  task_brief: DocumentTextIcon,
  task_inputs: BookIcon,
  task_outputs: DocumentArrowIcon,
  task_prerequisites: TimelineIcon,
  task_acceptance: ShieldCheckmarkIcon,
};
