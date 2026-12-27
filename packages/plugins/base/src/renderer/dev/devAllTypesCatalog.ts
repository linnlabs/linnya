import { isRecord } from '@linnya/foundation';
import type { JsonValue } from '@app/schemas';
import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import type { BaseCellPresentation, BaseColumnOption } from '@plugin/base/shared';
import type {
  BaseGridAssigneeCandidate,
  BaseGridRelationCandidate,
} from '../features/grid';
import {
  parseActorValue,
  parseAssetsValue,
  parseRelationValue,
} from '../features/grid';

function svgThumbDataUri(accentHex: string, tintHex: string, label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${accentHex}"/><stop offset="100%" stop-color="${tintHex}"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><circle cx="88" cy="64" r="24" fill="rgba(255,255,255,0.28)"/><path d="M0 152 L92 84 L164 134 L228 72 L320 144 L320 180 L0 180 Z" fill="rgba(255,255,255,0.24)"/><path d="M0 164 L120 112 L208 156 L276 116 L320 154 L320 180 L0 180 Z" fill="rgba(255,255,255,0.18)"/><rect x="16" y="14" width="44" height="22" rx="6" fill="rgba(15,23,42,0.28)"/><text x="38" y="29" text-anchor="middle" font-size="11" font-weight="600" font-family="sans-serif" fill="#ffffff">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const ASSET_URLS: Readonly<Record<string, string>> = {
  asset_keyframe_1: svgThumbDataUri('#3d825d', '#24583f', 'KF1'),
  asset_keyframe_2: svgThumbDataUri('#2563eb', '#1d4ed8', 'KF2'),
  asset_keyframe_3: svgThumbDataUri('#d9730d', '#9a4f06', 'KF3'),
  asset_portrait_1: svgThumbDataUri('#7c5a9e', '#4c3568', 'P1'),
};

export const RELATION_CATALOG: readonly BaseGridRelationCandidate[] = [
  { kind: 'record', id: 'char_gu', title: '人物 · 顾清川', subtitle: '主要角色' },
  { kind: 'record', id: 'char_shen', title: '人物 · 沈知微', subtitle: '主要角色' },
  { kind: 'document', id: 'doc_ch3', title: '第 3 章正文.md', subtitle: '章节文档' },
  { kind: 'record', id: 'char_old', title: '旧版反派草案', subtitle: '已弃用', inTrash: true },
  { kind: 'document', id: 'doc_brief', title: '尽调访谈纪要.md', subtitle: '研究资料' },
];

export const UNAVAILABLE_RELATION_KEYS: ReadonlySet<string> = new Set(
  RELATION_CATALOG.filter(item => item.inTrash).map(item => `${item.kind}:${item.id}`)
);

export function resolveRelationGroupLabel(key: SemanticRecordGroupKey): string | undefined {
  if (key === null || typeof key !== 'object') return undefined;
  if (key.kind === 'unavailable') return '目标不可用';
  const hit = RELATION_CATALOG.find(item => item.kind === key.kind && item.id === key.id);
  return hit?.title ?? `${key.kind === 'record' ? '记录' : '文档'} ${key.id}`;
}

export const ASSIGNEE_CATALOG: readonly BaseGridAssigneeCandidate[] = [
  { actor: { kind: 'user', id: 'me' }, label: '我（负责人）' },
  { actor: { kind: 'agent', id: 'writer' }, label: '写作 Agent' },
  { actor: { kind: 'agent', id: 'research' }, label: '研究 Agent' },
  { actor: { kind: 'external' }, label: '外部 Agent' },
];

export const STATUS_OPTIONS: readonly BaseColumnOption[] = [
  { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
  { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
  { id: 'st_review', name: '待审核', category: 'review', color: 'orange' },
  { id: 'st_done', name: '已完成', category: 'done', color: 'green' },
  { id: 'st_canceled', name: '已取消', category: 'canceled', color: 'red' },
];

export const PRIORITY_OPTIONS: readonly BaseColumnOption[] = [
  { id: 'pr_high', name: '高优', color: 'red' },
  { id: 'pr_mid', name: '常规', color: 'blue' },
  { id: 'pr_low', name: '低优', color: 'slate' },
];

export const TAG_OPTIONS: readonly BaseColumnOption[] = [
  { id: 'tg_novel', name: '长篇', color: 'purple' },
  { id: 'tg_drama', name: '短剧', color: 'pink' },
  { id: 'tg_research', name: '研究', color: 'teal' },
  { id: 'tg_review', name: '审校', color: 'yellow' },
];

export const TITLES = [
  '第 3 章关键帧审校',
  '人物小传与关系核对',
  '季度财报数据源追踪',
  '核心镜头分镜定稿',
  '访谈纪要归档整理',
  '世界观设定冲突排查',
];

function formatHostSchedulePresentation(value: JsonValue | undefined): string {
  if (!isRecord(value) || value.kind !== 'schedule') return '';
  const schedule = value.schedule;
  if (!isRecord(schedule)) return '不重复';
  const time = typeof schedule.time === 'string' ? schedule.time : '09:00';
  if (schedule.kind === 'once' && typeof schedule.date === 'string') {
    return `${schedule.date} ${time}（单次）`;
  }
  if (schedule.kind === 'hourly' && typeof schedule.every_hours === 'number') {
    const min = typeof schedule.minute === 'number' ? String(schedule.minute).padStart(2, '0') : '00';
    return `每 ${schedule.every_hours} 小时 :${min}`;
  }
  if (schedule.kind === 'daily') return `每天 ${time}（已到期）`;
  if (schedule.kind === 'weekdays') return `工作日 ${time}（已到期）`;
  if (schedule.kind === 'weekly' && Array.isArray(schedule.weekdays)) {
    const days = schedule.weekdays
      .filter((d): d is number => typeof d === 'number' && d >= 1 && d <= 7)
      .map(d => '一二三四五六日'[d - 1])
      .join('、');
    return `每周${days} ${time}`;
  }
  if (schedule.kind === 'monthly') {
    const label = schedule.day === 'last' ? '最后一天' : `${String(schedule.day)}日`;
    return `每月${label} ${time}`;
  }
  if (schedule.kind === 'cron' && typeof schedule.expression === 'string') {
    return `自定义 ${schedule.expression}`;
  }
  return '已设周期';
}

export function computeAllTypesPresentation(
  cells: Readonly<Record<string, JsonValue>>
): Record<string, BaseCellPresentation> {
  const out: Record<string, BaseCellPresentation> = {};

  const rel = parseRelationValue(cells.c9);
  if (rel && rel.targets.length > 0) {
    const relationItems = rel.targets.map(t => {
      const hit = RELATION_CATALOG.find(c => c.kind === t.kind && c.id === t.id);
      const title = hit?.title ?? `${t.kind === 'record' ? '记录' : '文档'} ${t.id}`;
      return { ...t, title: hit?.inTrash ? `${title}（已移入回收站）` : title, inTrash: hit?.inTrash };
    });
    out.c9 = { relationItems, text: relationItems.map(item => item.title).join('、'), sortKey: null };
  }

  const actorVal = parseActorValue(cells.c10);
  if (actorVal) {
    const hit = ASSIGNEE_CATALOG.find(c =>
      c.actor.kind === 'external'
        ? actorVal.actor.kind === 'external'
        : 'id' in actorVal.actor && actorVal.actor.kind === c.actor.kind && actorVal.actor.id === c.actor.id
    );
    out.c10 = {
      text: hit?.label ?? ('id' in actorVal.actor ? actorVal.actor.id : { automation: '自动化', plugin: '插件', external: '外部 Agent' }[actorVal.actor.kind]),
      sortKey:
        !('id' in actorVal.actor)
          ? actorVal.actor.kind
          : `${actorVal.actor.kind}:${actorVal.actor.id}`,
    };
  }

  const schedText = formatHostSchedulePresentation(cells.c11);
  if (schedText) {
    const rawNextAt =
      isRecord(cells.c11) && typeof cells.c11.nextAt === 'number' ? cells.c11.nextAt : null;
    out.c11 = { text: schedText, sortKey: rawNextAt };
  }

  const assets = parseAssetsValue(cells.c12);
  if (assets && assets.assetIds.length > 0) {
    out.c12 = {
      text: assets.assetIds
        .map(id => (id === assets.selectedAssetId ? `${id}（选定）` : id))
        .join('、'),
      sortKey: null,
    };
  }

  return out;
}
