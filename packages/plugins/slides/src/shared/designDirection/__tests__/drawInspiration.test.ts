import { describe, expect, it } from 'vitest';
import { EMPTY_DIRECTION_HISTORY, drawInspiration, type InspirationMeta } from '../index';

function meta(id: string, overrides: Partial<InspirationMeta> = {}): InspirationMeta {
  return {
    id,
    version: 1,
    name: id,
    summary: `${id} 的一句话`,
    family: 'print',
    scenarios: { culture: 2 },
    boldness: 2,
    imageUse: 'some',
    accent: 'fixed',
    covers: [{ id: 'a', name: '写法甲', slideKey: 'coverA' }, { id: 'b', name: '写法乙', slideKey: 'coverB' }],
    ...overrides,
  };
}

const POOL = [
  meta('exhibit', { family: 'spatial', imageUse: 'heavy' }),
  meta('feature', { family: 'print', imageUse: 'heavy' }),
  meta('lab', { family: 'science', scenarios: { teaching: 3 } }),
  meta('catalog', { family: 'archive', scenarios: { culture: 1, teaching: 1 } }),
  meta('newsprint', { family: 'print', scenarios: { culture: 1 } }),
];

const SEEDS = Array.from({ length: 300 }, (_, index) => `seed-${index}`);

function countRecommended(input: Omit<Parameters<typeof drawInspiration>[0], 'seed'>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const seed of SEEDS) {
    const id = drawInspiration({ ...input, seed })?.inspiration.id ?? 'none';
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

describe('drawInspiration', () => {
  it('只在适配本场景的灵感里推荐；备选与推荐分属不同家族、彼此也不同家族', () => {
    for (const seed of SEEDS.slice(0, 50)) {
      const draw = drawInspiration({ scenario: 'culture', requireImages: true, seed, inspirations: POOL });
      if (draw == null) throw new Error('文化场景有可用灵感');
      expect(['exhibit', 'feature', 'catalog', 'newsprint']).toContain(draw.inspiration.id);
      const families = [draw.inspiration, ...draw.alternatives].map(entry => entry.family);
      expect(new Set(families).size).toBe(families.length);
      expect(draw.alternatives.length).toBeLessThanOrEqual(2);
    }
  });

  it('没说离不开图片时不给以照片为主的灵感；离不开图片时不给基本不用照片的灵感', () => {
    const withoutImages = countRecommended({ scenario: 'culture', inspirations: POOL });
    expect(withoutImages.get('exhibit') ?? 0).toBe(0);
    expect(withoutImages.get('feature') ?? 0).toBe(0);
    const pool = [...POOL, meta('typographic', { family: 'art', imageUse: 'none', scenarios: { culture: 3 } })];
    const withImages = countRecommended({ scenario: 'culture', requireImages: true, inspirations: pool });
    expect(withImages.get('typographic') ?? 0).toBe(0);
  });

  it('场景没有合适的灵感，或合适的都被退回时返回 null，由调用方改发手法', () => {
    expect(drawInspiration({ scenario: 'business', seed: 's', inspirations: POOL })).toBeNull();
    expect(drawInspiration({ scenario: 'teaching', seed: 's', excludeIds: ['lab', 'catalog'], inspirations: POOL })).toBeNull();
  });

  it('本机最近用过的灵感少推，封面写法也少给最近用过的那种', () => {
    const input = { scenario: 'culture', requireImages: true, inspirations: POOL } as const;
    const fresh = countRecommended(input);
    const used = countRecommended({
      ...input,
      history: { ...EMPTY_DIRECTION_HISTORY, inspirationIds: ['exhibit'] },
    });
    expect(used.get('exhibit') ?? 0).toBeLessThan((fresh.get('exhibit') ?? 0) / 2);

    let coverA = 0;
    for (const seed of SEEDS) {
      const draw = drawInspiration({
        ...input,
        seed,
        history: { ...EMPTY_DIRECTION_HISTORY, inspirationCovers: ['exhibit:a', 'feature:a', 'catalog:a', 'newsprint:a'] },
      });
      if (draw?.cover.id === 'a') coverA += 1;
    }
    expect(coverA).toBeLessThan(SEEDS.length * 0.35);
  });

  it('同一种子、同一历史得到同一结果', () => {
    const input = { scenario: 'culture', requireImages: true, seed: 'repeat', inspirations: POOL } as const;
    expect(drawInspiration(input)).toEqual(drawInspiration(input));
  });
});
