import type { Inspiration } from '../definitions/inspirationContract';
import type { InspirationDraw } from './drawInspiration';

/**
 * 给 Agent 的灵感：先讲怎么用，再附说明和样张原文。
 *
 * 说明和样张整份给出（约 8–10k token，每份稿一次），比让 Agent 自己去读几份资源省调用；
 * 文案不出现“抽签”“签池”，也不让 Agent 在计划里说灵感是怎么来的。
 */
export function formatInspirationForAgent(draw: InspirationDraw, inspiration: Inspiration): string {
  const { meta } = inspiration;
  const { cover } = draw;
  const otherCovers = meta.covers.length > 1 ? '样张里其余封面写法不用。' : '';
  const alternatives = draw.alternatives.length > 0
    ? `备选灵感：${draw.alternatives.map((entry) => `${entry.name}（${entry.id}）`).join('、')}。`
    : '';
  const lines = [
    `本稿灵感：${meta.name}（${draw.drawId}）`,
    meta.summary,
    '',
    `封面：用样张里 slideKey 为 "${cover.slideKey}" 的那一页（${cover.name}）。${otherCovers}`,
    `${alternatives}只有这个灵感明显不适合本稿内容，或研究后找不到它要的素材时，才再调用 ppt_direction，在 rejected 里写明 id "${meta.id}" 与理由，程序会换一个；不要因为不熟悉就退回。`,
    '',
    '怎么用：',
    '1. 下面的说明和样张就是本稿的视觉系统：颜色、字体和版面骨架照用，不另起一套，也不混进别的风格。',
    '2. 页型按内容挑：不必每种都用，同一种可以重复用；样张没有的页按说明里“样张没有的页怎么做”搭。每页只放内容真有的条目，不为填满样张的格子补内容，也不为塞进样张删内容。',
    '3. 样张里的占位文字（〈…〉）、占位数字和占位图片（REPLACE）都换成本稿的真实内容和文件，不要照抄；几何函数照抄，只改参数，不改公式。',
    '4. 写 ppt_plan 时，visualDirection 用自己的话写理念、构图和记忆点，不提灵感是怎么来的。',
    `5. 样张顶部的 direction 对象照抄进 deck.js：drawId 写 "${draw.drawId}"，inspiration 写 { id: "${meta.id}", version: ${meta.version}, cover: "${cover.id}" }；颜色和字体都从样张的常量取，并在 compose({ theme: { ..., direction } }) 里声明。确实要加颜色或字体时，先补进 direction 再用；inspect 会按它逐页对照底色、字体和颜色。`,
    meta.accent === 'photo'
      ? '6. 强调色按说明里的“可变项”从照片取色，只换说明写明的那一个颜色，direction.palette 里同步换掉；imagePalette 写选中那一套的 { id, excludedHues }（例如“排除 品红315°-15°”写 [[315, 15]]），取不出颜色写 { unavailable: "no_subject_color" }。'
      : '6. 这个灵感配色固定，不运行 linnya palette suggest；direction.imagePalette 保持 { source: "inspiration" }。',
    '',
    '—— 灵感说明 ——',
    inspiration.guide.trim(),
    '',
    '—— 样张 sample.js（可以直接运行） ——',
    inspiration.sample.trim(),
  ];
  return lines.join('\n');
}
