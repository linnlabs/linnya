import type {
  DiagnosticBox,
  DiagnosticEvidence,
  DiagnosticFinding,
  DiagnosticNodeRef,
} from '../../../engine/quality/definitions';

const SIDE = { left: '左', right: '右', top: '上', bottom: '下' };
const AXIS = { horizontal: '宽度', vertical: '高度' };

// 只消除显示中的浮点尾数。原值随 evidence 返回，阈值、意图和分级均由检查引擎判定。
function display(value: number): string {
  return String(Number(value.toPrecision(5)));
}

function percent(value: number): string {
  return `${display(value * 100)}%`;
}

function position(box: Pick<DiagnosticBox, 'x' | 'y'>): string {
  return `（${display(box.x)}, ${display(box.y)}）英寸`;
}

function size(box: DiagnosticBox): string {
  return `${display(box.w)} × ${display(box.h)} 英寸`;
}

function objectName(node: DiagnosticNodeRef): string {
  // 图形的 label 常是截断的系统 ID，给出位置才能在渲染图上找到对应的底图。
  if (node.kind === 'svgGraphic') return `SVG 图形（左上角 x = ${display(node.finalBox.x)}、y = ${display(node.finalBox.y)} 英寸）`;
  return `「${node.label}」`;
}

function textLocation({ node, tableCell }: Extract<DiagnosticEvidence, { kind: 'text_layout' }>): string {
  const cell = tableCell ? `第 ${tableCell.rowIndex + 1} 行第 ${tableCell.columnIndex + 1} 列` : '';
  return `${objectName(node)}${cell}`;
}

export function formatSlidesCliFindingMessage(finding: DiagnosticFinding): string {
  return `第 ${finding.slides.join('、')} 页，${describeFinding(finding)}。`;
}

/** 按 code 缩窄证据类型，新增规则时必须同时说明观察到了什么。建议仍由 action 独立给出。 */
function describeFinding(finding: DiagnosticFinding): string {
  const { code, evidence: e } = finding;
  switch (code) {
    case 'out_of_bounds':
      return `${objectName(e.node)}越出页面${e.violatedSides.map(side =>
        `${SIDE[side]}边 ${display(-e.margins[side])} 英寸`).join('、')}，允许出血 ${display(e.thresholdInches)} 英寸`;
    case 'element_edge_margin':
      return `${objectName(e.node)}距页面${e.violatedSides.map(side =>
        `${SIDE[side]}边 ${display(e.margins[side])} 英寸`).join('、')}，小于安全边距 ${display(e.thresholdInches)} 英寸`;
    case 'element_overlap':
    case 'text_decoration_collision': {
      const [first, second] = e.nodes;
      const relation = code === 'text_decoration_collision' ? '相交（装饰与文字行）' : '的边界框重叠';
      // 文字之间的交集可能来自字行，覆盖率来自元素框，不能用交集面积重新计算。
      return `${objectName(first)}与${objectName(second)}${relation}，重叠区域左上角在${position(e.intersection)}，`
        + `尺寸为 ${size(e.intersection)}，重叠占较小框的 ${percent(e.smallerCoveredRatio)}`;
    }
    case 'origin_stacking':
      return `${e.nodes.map(objectName).join('、')}的左上角都在${position(e.anchor)}附近，容差 ${display(e.toleranceInches)} 英寸`;
    case 'zero_sized_renderable':
      return `${objectName(e.node)}的尺寸为 ${size(e.node.finalBox)}，`
        + `${e.zeroAxes.map(axis => AXIS[axis]).join('、')}不超过 ${display(e.thresholdInches)} 英寸`;
    case 'layout_constraint_compressed':
      return `${objectName(e.node)}在${objectName(e.parent)}中的${AXIS[e.axis]}由声明的 ${display(e.declaredInches)} 英寸压缩至 ${display(e.finalInches)} 英寸`;
    case 'descendant_outside_computed_parent':
      return `${e.descendants.map(objectName).join('、')}越出父容器${objectName(e.parent)}的${e.overflowSides.map(side => SIDE[side]).join('、')}边界`;
    case 'text_outside_container':
      return `${objectName(e.textNode)}共 ${e.actualLineCount} 行，`
        + `其中 ${e.overflowLineCount} 行越出推定底框${objectName(e.containerNode)}的${e.overflowSides.map(side => SIDE[side]).join('、')}边界，`
        + `最多越出 ${display(e.maxOverflowInches)} 英寸`;
    case 'text_overflow_risk': {
      const axes = [e.horizontalOverflow && '横向', e.verticalOverflow && '纵向'].filter(Boolean).join('、');
      const basis = e.basis === 'estimated' || e.advanceSource === 'heuristic' ? '估算' : '排版后';
      return `${textLocation(e)}${basis}有${axes}溢出风险，共 ${e.actualLineCount} 行，最长行宽 ${display(e.maxLineWidthInches)} 英寸，`
        + `内容区宽 ${display(e.contentWidthInches)} 英寸，内容高 ${display(e.contentHeightInches)} 英寸，隐藏 ${e.hiddenLineCount} 行`;
    }
    case 'short_numeric_text_wrapped':
      return `${textLocation(e)}中的数字被排成 ${e.actualLineCount} 行，内容区宽 ${display(e.contentWidthInches)} 英寸`;
    case 'text_single_glyph_last_line':
      return `${textLocation(e)}第 ${e.paragraphIndex + 1} 段的最后一行仅有「${e.orphanText}」`;
    case 'empty_slide':
      return `页面内可渲染元素为 ${e.observedCount} 个`;
    case 'data_page_missing_source':
      return `有 ${e.triggeringNodeIds.length} 个图表或表格，页底 ${display(e.inspectedRegion.h)} 英寸内检测到 ${e.observedCount} 个文本框，可能缺少来源标注`;
    case 'font_size_below_floor':
      if (e.node?.kind === 'formula') {
        return `公式${objectName(e.node)}在预览中的有效字号为 ${display(e.actual)} pt，低于下限 ${display(e.threshold)} pt`;
      }
      return `${e.node ? objectName(e.node) : '文本'}的最小字号为 ${display(e.actual)} pt，`
        + `低于下限 ${display(e.threshold)} pt`;
    case 'font_size_tier_overload':
      return `共使用 ${e.actual} 档字号（各档代表值为 ${e.samples.map(display).join('、')} pt），超过建议上限 ${e.threshold} 档`;
    case 'font_family_inconsistent':
      return `${e.script} 文本使用了 ${e.familyCount} 个字体族（${e.resolvedFamilies.join('、')}），`
        + `超过建议上限 ${e.limit} 个`;
    case 'font_unresolved':
      return `${e.runCount} 处文字的字体未能解析，涉及 ${e.unresolvedFamilies.join('、')}`;
    case 'font_family_substituted':
      return `${e.runCount} 处文字指定的 ${e.requestedFamily} 被替换为 ${e.resolvedFamily}`;
    case 'font_style_substituted':
      return `${e.runCount} 处文字的字形样式发生替换，`
        + `首处位于第 ${e.firstAffectedSlide} 页，指定 ${e.requestedFamily} ${e.requestedStyle}，实际使用 ${e.resolvedFamily} ${e.resolvedStyle}`;
    case 'font_not_deliverable':
      return `${e.runCount} 处文字使用的 ${e.requestedFamily} 不在 Office 可交付字体清单中`;
    case 'direction_background_off':
      return `背景色 ${e.observed.join('、')} 与声明的背景色 ${e.declared.join('、')} 不符`;
    case 'direction_font_undeclared':
      return `使用了未声明的字体 ${e.observed.join('、')}，声明的字体为 ${e.declared.join('、')}`;
    case 'direction_color_off_palette':
      return `颜色 ${e.observed.join('、')} 偏离声明的配色 ${e.declared.join('、')}`;
    case 'direction_color_excluded_hue':
      return `颜色 ${e.observed.join('、')} 落入排除色相范围 ${e.declared.join('、')}`;
    case 'direction_image_palette_missing':
      return `${e.observed.join('、')}，但${e.declared.join('、')}`;
    case 'palette_too_diverse':
      return `页面颜色分为 ${e.hueClusterCount} 个色相组，`
        + `超过建议上限 ${e.limit} 个`;
    case 'primary_hue_drift':
      return `各页主色相的圆形标准差为 ${display(e.circularStdDevDegrees)}°，超过阈值 ${display(e.thresholdDegrees)}°`;
    case 'text_contrast_low':
      return `${objectName(e.textNode)}的文字颜色 ${e.textColor} 与底色 ${e.backgroundColor} 的最低对比度为 ${display(e.contrastRatio)}∶1，`
        + `${e.sampleCount} 个采样点中有 ${e.belowThresholdSampleCount} 个低于 ${display(e.thresholdRatio)}∶1`;
    case 'image_aspect_distorted':
      return `图片${objectName(e.node)}的原始宽高比为 ${display(e.naturalAspect)}，拉伸后为 ${display(e.frameAspect)}，偏差 ${percent(e.deviationRatio)}，`
        + `容差 ${percent(e.thresholdRatio)}`;
    case 'image_resolution_low':
      return `图片${objectName(e.node)}的有效分辨率是 ${e.effectivePpi} ppi，`
        + `为目标 ${e.targetPpi} ppi 的 ${percent(e.ratio)}，低于 ${percent(e.thresholdRatio)} 的下限`;
    case 'chart_identity_missing':
      return `图表${objectName(e.node)}有 ${e.unidentifiedLabelCount} 个${e.missingIdentity === 'categories' ? '类别' : '系列'}无法从图例或标签辨认`;
    case 'chart_label_capacity_exceeded':
      return `图表${objectName(e.node)}的 ${e.labelCount} 个${e.channel === 'category_axis' ? '类目轴标签' : '数据标签'}预计需要 ${display(e.estimatedRequiredSpanInches)} 英寸，`
        + `可用空间为 ${display(e.availableSpanInches)} 英寸`;
    case 'text_too_dense':
    case 'text_too_sparse':
      return `文本框面积占页面的 ${percent(e.actual)}，${e.operator === 'gt' ? '高于' : '低于'}参考值 ${percent(e.threshold)}`;
    case 'weak_hierarchy':
      return `最高和最矮文本框的高度差为 ${display(e.actual)} 英寸，低于参考值 ${display(e.threshold)} 英寸`;
    case 'unbalanced_whitespace':
      return `页面${e.axis === 'horizontal' ? '左右' : '上下'}留白的不平衡比例为 ${percent(e.imbalanceRatio)}，超过参考值 ${percent(e.threshold)}`;
    case 'too_many_elements':
      return `页面有 ${e.actual} 个可渲染元素，超过建议上限 ${e.threshold} 个`;
    case 'content_area_underused':
      return `正文区有一段连续留白，高度占整页的 ${percent(e.actual)}，参考值为 ${percent(e.threshold)}`;
    case 'missing_visual_anchor':
      return `最大元素${objectName(e.largestNode)}占页面的 ${percent(e.largestAreaRatio)}（参考值 ${percent(e.areaRatioThreshold)}），`
        + `最大字号为 ${display(e.maxFontSizePt)} pt（参考值 ${display(e.fontSizeThresholdPt)} pt）`;
    case 'slide_repetition':
      return `页面结构相似度为 ${percent(e.structureSimilarity)}（参考值 ${percent(e.structureThreshold)}），`
        + `内容相似度为 ${percent(e.contentSimilarity)}（参考值 ${percent(e.contentThreshold)}）`;
    case 'probable_title_too_small':
      return `疑似标题${objectName(e.node)}的字号为 ${display(e.fontSizePt)} pt，`
        + `低于参考值 ${display(e.fontSizeThresholdPt)} pt`;
    case 'paragraph_text_too_long':
      return `正文${objectName(e.node)}共 ${e.characterCount} 个字符${e.characterThreshold == null ? '' : `，超过参考值 ${e.characterThreshold} 个`}`;
    case 'title_ends_with_question':
      return `疑似标题${objectName(e.node)}使用 ${display(e.fontSizePt)} pt 字号，以问号结尾`;
  }
}
