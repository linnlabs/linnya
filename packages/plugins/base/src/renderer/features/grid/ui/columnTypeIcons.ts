import type { BaseColumnTypeId } from '@plugin/base/shared';
import {
  CalendarIcon,
  CheckmarkIcon,
  ChevronCircleIcon,
  ClockIcon,
  DocumentIcon,
  ExternalLinkIcon,
  ImageIcon,
  LinkIcon,
  NumberSymbolIcon,
  NumberedListIcon,
  PersonIcon,
  ProgressCircleIcon,
  RefreshIcon,
  TagIcon,
  TextIcon,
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
};
