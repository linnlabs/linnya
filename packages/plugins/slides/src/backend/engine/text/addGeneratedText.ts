import type PptxGenJS from 'pptxgenjs';
import type { Box, FreeformTextElement } from '@plugin/slides/shared';
import { mapPosition, mapTextParagraphLineSpacingToProps, mapTextParagraphStyleToProps, mapTextRunStyleToProps } from '../visual/presentationVisualDefaults';
import { resolveGeneratedPptxTextLayoutOptions } from './textLayoutPptxOptions';
import { splitPptxRunsIntoParagraphs } from './pptxRichTextParagraphs';
import { mapBoxPaint } from '../visual/pptxPaintCompileAdapter';
import { resolveTextEffectsObjectName, type PptxPaintCompileContext } from '../visual/pptxPaintPatchPlan';
import type { FormulaPptxCompileContext } from '../mathFormula/pptx/formulaPptxPlan';

export function addGeneratedText(
  slide: PptxGenJS.Slide,
  el: FreeformTextElement,
  position: Box,
  formulaContext?: FormulaPptxCompileContext,
  paintContext?: PptxPaintCompileContext,
): void {
  const textStyle = mapTextParagraphStyleToProps(el.style);
  const box = {
    ...mapPosition(position),
    ...mapBoxPaint(el.style),
    ...resolveGeneratedPptxTextLayoutOptions(
      el.position,
      'resize-shape',
      'plain-textbox',
      { padding: el.textPadding, wrap: el.textWrap, verticalAlign: el.style?.valign },
    ),
  };
  const effectsObjectName = resolveTextEffectsObjectName(el, paintContext);

  if (typeof el.content === 'string') {
    slide.addText(el.content, {
      ...textStyle,
      ...box,
      ...(effectsObjectName ? { objectName: effectsObjectName } : {}),
    });
  } else if (Array.isArray(el.content)) {
    // 富文本行距由每段首个 run 承载，避免 textbox 再叠加一次。
    const richTextBoxStyle = { ...textStyle };
    delete richTextBoxStyle.lineSpacing;
    delete richTextBoxStyle.lineSpacingMultiple;
    const paragraphLineSpacing = mapTextParagraphLineSpacingToProps(el.style);
    const hasFormula = el.content.some((run) => 'formula' in run);
    if (hasFormula && !formulaContext) {
      throw new Error('Inline Formula compilation requires a formula context.');
    }
    const textBox = hasFormula ? formulaContext?.createInlineTextBox(el.position) : undefined;
    const runs: PptxGenJS.TextProps[] = el.content.map((run) => {
      if ('text' in run) {
        return {
          text: run.text,
          options: mapTextRunStyleToProps(run.style),
        };
      }
      if (!textBox) throw new Error('Inline Formula text box context is missing.');
      const entry = textBox.register(run.formula);
      return {
        text: entry.placeholderToken,
        options: {
          fontFace: 'Cambria Math',
          fontSize: run.formula.fontSize,
          color: run.formula.color.slice(1),
        },
      };
    });
    slide.addText(splitPptxRunsIntoParagraphs(runs, paragraphLineSpacing), {
      ...richTextBoxStyle,
      ...box,
      ...(textBox ? { objectName: textBox.objectName } : {}),
      ...(effectsObjectName ? { objectName: effectsObjectName } : {}),
    });
  }
}
