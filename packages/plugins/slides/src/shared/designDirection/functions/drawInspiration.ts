import type { DirectionBoldness, DirectionScenario } from '../definitions/directionContract';
import type { InspirationCover, InspirationMeta } from '../definitions/inspirationContract';
import { BOLDNESS_WEIGHTS, DEFAULT_BOLDNESS_BY_SCENARIO } from '../pool/axes';
import {
  EMPTY_DIRECTION_HISTORY,
  createSeededRandom,
  pickWeighted,
  recentUseFactor,
  type DirectionHistory,
} from './drawDirection';

/** 同一个灵感最近 3 份用过的封面写法，这次少给。 */
const RECENT_COVER_WINDOW = 3;
const RECENT_COVER_FACTOR = 0.3;
const MAX_ALTERNATIVES = 2;

export interface DrawInspirationInput {
  readonly scenario: DirectionScenario;
  readonly boldness?: DirectionBoldness;
  /**
   * 稿子离不开图片：不给基本不用照片的灵感；没说离不开时，也不给以照片为主的灵感，
   * 免得一份以数据和图表为主的汇报被推去找一整套照片。
   */
  readonly requireImages?: boolean;
  readonly seed: string;
  readonly history?: DirectionHistory;
  /** Agent 写明理由退回的灵感，本次不再给出。 */
  readonly excludeIds?: readonly string[];
  readonly inspirations: readonly InspirationMeta[];
}

export interface InspirationDraw {
  readonly drawId: string;
  readonly seed: string;
  readonly scenario: DirectionScenario;
  readonly boldness: DirectionBoldness;
  /** 推荐给本稿的灵感：由程序按权重随机指定，不由 Agent 挑，多样性才不会在最后一步塌缩成最稳妥的那个。 */
  readonly inspiration: InspirationMeta;
  readonly cover: InspirationCover;
  /** 同场景里另外几个家族不同的灵感，给用户换着看；灵感少的场景可能不足两个。 */
  readonly alternatives: readonly InspirationMeta[];
}

/**
 * 给本稿推荐一个灵感，另备两个。
 *
 * 权重与手法卡同一套：场景权重 × 大胆度 × 本机最近用过的降权。这个场景没有合适的灵感时返回 null，
 * 由调用方改发手法卡（过渡期做法：等每类场景都有至少两个灵感后删掉手法卡这条路）。
 */
export function drawInspiration(input: DrawInspirationInput): InspirationDraw | null {
  const random = createSeededRandom(input.seed);
  const boldness = input.boldness ?? DEFAULT_BOLDNESS_BY_SCENARIO[input.scenario];
  const history = input.history ?? EMPTY_DIRECTION_HISTORY;
  const weightOf = (meta: InspirationMeta) => inspirationWeight(meta, input, boldness, history);

  const inspiration = pickWeighted(random, input.inspirations, weightOf);
  if (inspiration == null) return null;
  const cover = pickCover(random, inspiration, history);

  const alternatives: InspirationMeta[] = [];
  for (let index = 0; index < MAX_ALTERNATIVES; index += 1) {
    const usedFamilies = new Set([inspiration.family, ...alternatives.map((meta) => meta.family)]);
    const next = pickWeighted(random, input.inspirations, (meta) =>
      (usedFamilies.has(meta.family) ? 0 : weightOf(meta)));
    if (next == null) break;
    alternatives.push(next);
  }

  return {
    drawId: `${input.seed}-1`,
    seed: input.seed,
    scenario: input.scenario,
    boldness,
    inspiration,
    cover,
    alternatives,
  };
}

function inspirationWeight(
  meta: InspirationMeta,
  input: DrawInspirationInput,
  boldness: DirectionBoldness,
  history: DirectionHistory,
): number {
  if (input.excludeIds?.includes(meta.id)) return 0;
  const scenarioWeight = meta.scenarios[input.scenario] ?? 0;
  if (scenarioWeight === 0) return 0;
  if (input.requireImages === true && meta.imageUse === 'none') return 0;
  if (input.requireImages !== true && meta.imageUse === 'heavy') return 0;
  return scenarioWeight
    * BOLDNESS_WEIGHTS[boldness][meta.boldness - 1]!
    * recentUseFactor(meta.id, history.inspirationIds);
}

function pickCover(random: () => number, meta: InspirationMeta, history: DirectionHistory): InspirationCover {
  const recent = history.inspirationCovers.filter((entry) => entry.startsWith(`${meta.id}:`)).slice(0, RECENT_COVER_WINDOW);
  const picked = pickWeighted(random, meta.covers, (cover) =>
    (recent.includes(`${meta.id}:${cover.id}`) ? RECENT_COVER_FACTOR : 1));
  // covers 至少一种（schema 保证），权重都大于 0，pickWeighted 必然有结果。
  if (picked == null) throw new Error(`灵感 ${meta.id} 没有封面写法`);
  return picked;
}
