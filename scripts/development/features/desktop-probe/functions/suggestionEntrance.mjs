/** 菜单左缘与触发文字左缘的允许偏差，以及菜单与触发文字之间的允许间距（CSS 像素）。 */
const ALIGN_TOLERANCE_PX = 1;
const GAP_RANGE_PX = [2, 12];
/** 外壳位置在进场期间的允许偏差：几何取整误差以内。 */
const SHELL_TOLERANCE_PX = 1;

const round = value => Math.round(value * 10) / 10;

/**
 * 判断一次建议菜单的进场采样：整棵弹层里恰好一层在淡入、位移或缩放，外壳一出现就在最终位置上，并贴着触发文字。
 * 第二层动画（外壳自己再播一次）会让透明度相乘、位移相加，看起来是闪一下再弹出，所以按“变化的层数”判，
 * 不认具体类名，也不区分 CSS 动画、过渡还是脚本驱动。返回违例列表，空数组表示通过。
 */
export function checkSuggestionEntrance({ layers, shells, trigger, panel }) {
  const violations = [];
  const moving = layers.filter(({ values }) => new Set(values).size > 1);
  if (moving.length !== 1) {
    violations.push(`应有且只有 1 层播放进场效果，实际 ${moving.length} 层：${moving.map(layer => layer.name).join('、') || '无'}`);
  }

  // 放在下方时上沿固定，翻到上方时下沿固定；候选数量变化只应改变另一条边。
  const below = panel.top >= trigger.bottom;
  const fixedEdge = below ? 'top' : 'bottom';
  const last = shells.at(-1);
  const jumped = shells.find(shell => Math.abs(shell.left - last.left) > SHELL_TOLERANCE_PX
    || Math.abs(shell[fixedEdge] - last[fixedEdge]) > SHELL_TOLERANCE_PX);
  if (jumped) {
    violations.push(`外壳进场途中移动：从 (${round(jumped.left)}, ${round(jumped[fixedEdge])}) 到 (${round(last.left)}, ${round(last[fixedEdge])})`);
  }

  if (Math.abs(panel.left - trigger.left) > ALIGN_TOLERANCE_PX) {
    violations.push(`菜单左缘 ${round(panel.left)} 没有对齐触发文字左缘 ${round(trigger.left)}`);
  }
  const gap = below ? panel.top - trigger.bottom : trigger.top - panel.bottom;
  if (gap < GAP_RANGE_PX[0] || gap > GAP_RANGE_PX[1]) {
    violations.push(`菜单与触发文字相距 ${round(gap)}px，应在 ${GAP_RANGE_PX.join('–')}px 之间`);
  }
  return violations;
}
