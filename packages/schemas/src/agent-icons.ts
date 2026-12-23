/**
 * Agent 头像可选的内置图标：编号、中英文名称和分组。图形在界面侧，按编号取。
 * 编号会存进用户的 Agent 设置，只能增加，不能改名或删除。
 * 人物、动物的头像和雪花为自绘，其余图形取自 Fluent System Icons（MIT）。
 */
export const AGENT_ICON_GROUPS = [
  {
    id: 'people',
    title: '人物',
    titleEn: 'People',
    icons: [
      { id: 'person-short', title: '短发', titleEn: 'Short hair' },
      { id: 'person-long', title: '长发', titleEn: 'Long hair' },
      { id: 'person-bun', title: '丸子头', titleEn: 'Hair bun' },
      { id: 'person-ponytail', title: '马尾', titleEn: 'Ponytail' },
      { id: 'person-bob', title: '齐刘海', titleEn: 'Bob with bangs' },
      { id: 'person-curly', title: '卷发', titleEn: 'Curly hair' },
      { id: 'person-beard', title: '胡子', titleEn: 'Beard' },
      { id: 'person-shades', title: '墨镜', titleEn: 'Sunglasses' },
      { id: 'person-graduate', title: '博士', titleEn: 'Graduate' },
      { id: 'person-chef', title: '厨师', titleEn: 'Chef' },
      { id: 'person-doctor', title: '医生', titleEn: 'Doctor' },
      { id: 'person-nurse', title: '护士', titleEn: 'Nurse' },
      { id: 'person-engineer', title: '工程师', titleEn: 'Engineer' },
      { id: 'person-detective', title: '侦探', titleEn: 'Detective' },
      { id: 'person-captain', title: '船长', titleEn: 'Captain' },
      { id: 'person-astronaut', title: '宇航员', titleEn: 'Astronaut' },
      { id: 'person-support', title: '客服', titleEn: 'Support agent' },
      { id: 'person-painter', title: '画家', titleEn: 'Painter' },
      { id: 'person-farmer', title: '农夫', titleEn: 'Farmer' },
      { id: 'person-suit', title: '商务', titleEn: 'Business person' },
      { id: 'person-cap', title: '鸭舌帽', titleEn: 'Cap' },
      { id: 'person-beanie', title: '毛线帽', titleEn: 'Beanie' },
      { id: 'person-pigtails', title: '双马尾', titleEn: 'Pigtails' },
      { id: 'person-pilot', title: '飞行员', titleEn: 'Pilot' },
    ],
  },
  {
    id: 'animals',
    title: '动物',
    titleEn: 'Animals',
    icons: [
      { id: 'cat-face', title: '猫', titleEn: 'Cat' },
      { id: 'dog-face', title: '狗', titleEn: 'Dog' },
      { id: 'fox-face', title: '狐狸', titleEn: 'Fox' },
      { id: 'panda-face', title: '熊猫', titleEn: 'Panda' },
      { id: 'rabbit-face', title: '兔', titleEn: 'Rabbit' },
      { id: 'lion-face', title: '狮子', titleEn: 'Lion' },
      { id: 'koala-face', title: '考拉', titleEn: 'Koala' },
      { id: 'pig-face', title: '猪', titleEn: 'Pig' },
      { id: 'frog-face', title: '青蛙', titleEn: 'Frog' },
      { id: 'owl-face', title: '猫头鹰', titleEn: 'Owl' },
      { id: 'penguin-face', title: '企鹅', titleEn: 'Penguin' },
      { id: 'chick-face', title: '小鸡', titleEn: 'Chick' },
    ],
  },
  {
    id: 'work',
    title: '工作',
    titleEn: 'Work',
    icons: [
      { id: 'briefcase', title: '公文包', titleEn: 'Briefcase' },
      { id: 'scales', title: '天平', titleEn: 'Scales' },
      { id: 'gavel', title: '法槌', titleEn: 'Gavel' },
      { id: 'certificate', title: '证书', titleEn: 'Certificate' },
      { id: 'trophy', title: '奖杯', titleEn: 'Trophy' },
      { id: 'news', title: '报纸', titleEn: 'Newspaper' },
      { id: 'headset', title: '耳麦', titleEn: 'Headset' },
      { id: 'hat-graduation', title: '学士帽', titleEn: 'Graduation cap' },
    ],
  },
  {
    id: 'money',
    title: '钱和物',
    titleEn: 'Business',
    icons: [
      { id: 'wallet', title: '钱包', titleEn: 'Wallet' },
      { id: 'money', title: '钞票', titleEn: 'Banknote' },
      { id: 'calculator', title: '计算器', titleEn: 'Calculator' },
      { id: 'cart', title: '购物车', titleEn: 'Shopping cart' },
      { id: 'box', title: '箱子', titleEn: 'Box' },
      { id: 'vehicle-truck-profile', title: '货车', titleEn: 'Truck' },
      { id: 'building', title: '大楼', titleEn: 'Building' },
      { id: 'building-bank', title: '银行', titleEn: 'Bank' },
      { id: 'building-factory', title: '工厂', titleEn: 'Factory' },
      { id: 'building-shop', title: '店铺', titleEn: 'Shop' },
    ],
  },
  {
    id: 'life',
    title: '生活',
    titleEn: 'Life',
    icons: [
      { id: 'airplane', title: '飞机', titleEn: 'Airplane' },
      { id: 'luggage', title: '行李箱', titleEn: 'Luggage' },
      { id: 'map', title: '地图', titleEn: 'Map' },
      { id: 'compass-northwest', title: '指南针', titleEn: 'Compass' },
      { id: 'vehicle-car', title: '汽车', titleEn: 'Car' },
      { id: 'drink-coffee', title: '咖啡', titleEn: 'Coffee' },
      { id: 'food', title: '餐具', titleEn: 'Cutlery' },
      { id: 'dumbbell', title: '哑铃', titleEn: 'Dumbbell' },
      { id: 'sport-soccer', title: '足球', titleEn: 'Football' },
      { id: 'games', title: '游戏', titleEn: 'Game controller' },
      { id: 'chess', title: '棋', titleEn: 'Chess' },
      { id: 'stethoscope', title: '听诊器', titleEn: 'Stethoscope' },
      { id: 'heart-pulse', title: '心电图', titleEn: 'Heart rate' },
      { id: 'couch', title: '沙发', titleEn: 'Sofa' },
      { id: 'vehicle-bicycle', title: '自行车', titleEn: 'Bicycle' },
      { id: 'tent', title: '帐篷', titleEn: 'Tent' },
    ],
  },
  {
    id: 'nature',
    title: '自然',
    titleEn: 'Nature',
    icons: [
      { id: 'leaf-two', title: '叶子', titleEn: 'Leaf' },
      { id: 'tree-deciduous', title: '树', titleEn: 'Tree' },
      { id: 'weather-sunny', title: '太阳', titleEn: 'Sun' },
      { id: 'weather-moon', title: '月亮', titleEn: 'Moon' },
      { id: 'weather-rain', title: '雨', titleEn: 'Rain' },
      { id: 'fire', title: '火', titleEn: 'Fire' },
      { id: 'drop', title: '水滴', titleEn: 'Water drop' },
      { id: 'weather-snowflake', title: '雪花', titleEn: 'Snowflake' },
    ],
  },
] as const;

export type AgentIconId = (typeof AGENT_ICON_GROUPS)[number]['icons'][number]['id'];

const AGENT_ICON_IDS: ReadonlySet<string> = new Set(
  AGENT_ICON_GROUPS.flatMap(group => group.icons.map(icon => icon.id)),
);

export function isAgentIconId(value: string): value is AgentIconId {
  return AGENT_ICON_IDS.has(value);
}
