import { modify, ModifyImageHelper, ModifyTextHelper } from 'pptx-automizer';
import type { ChartData, TableData } from 'pptx-automizer';
import type { FindElementSelector, ModificationCallback } from 'pptx-automizer/dist/types/types';
import type { DeckSpec, PatchTarget, TableCell as DomainTableCell } from '@plugin/slides/shared';
import type { StructuredCompilerPort } from '../types';
import type {
  AutomizerPort,
  AutomizerSlidePort,
  ChartDataInput,
  ElementLevelOp,
  PatchPlan,
  TableDataInput,
} from './types.js';

export async function loadInsertionSources(
  automizer: AutomizerPort,
  structuredCompiler: StructuredCompilerPort,
  plan: PatchPlan,
): Promise<void> {
  let insertIndex = 0;
  for (const entries of plan.insertions.values()) {
    for (const entry of entries) {
      const singleSlideDeck: DeckSpec = {
        title: 'insertion',
        slides: [{ slideNumber: 1, spec: entry.spec }],
      };
      const buffer = await structuredCompiler.compileDeck(singleSlideDeck);
      const label = `ins-${insertIndex}`;
      insertIndex += 1;
      entry.sourceLabel = label;
      automizer.load(buffer, label);
    }
  }
}

export function buildSlideSequence(
  automizer: AutomizerPort,
  plan: PatchPlan,
  slideOrder: number[],
): void {
  const preInsertions = plan.insertions.get(0);
  if (preInsertions) {
    for (const entry of preInsertions) {
      automizer.addSlide(entry.sourceLabel, 1);
    }
  }

  for (const slideNumber of slideOrder) {
    const slideOps = plan.elementOps.get(slideNumber) ?? [];

    if (slideOps.length > 0) {
      automizer.addSlide('src', slideNumber, (slide) => {
        for (const op of slideOps) {
          applyElementOp(slide, op);
        }
      });
    } else {
      automizer.addSlide('src', slideNumber);
    }

    const postInsertions = plan.insertions.get(slideNumber);
    if (postInsertions) {
      for (const entry of postInsertions) {
        automizer.addSlide(entry.sourceLabel, 1);
      }
    }
  }
}

function applyElementOp(
  slide: Pick<AutomizerSlidePort, 'modifyElement'>,
  op: ElementLevelOp,
): void {
  switch (op.op) {
    case 'modify_text': {
      slide.modifyElement(buildElementSelector(op.target), ModifyTextHelper.setText(op.text));
      break;
    }
    case 'replace_image': {
      slide.modifyElement(
        buildElementSelector(op.target),
        ModifyImageHelper.setRelationTarget(op.newImage) as unknown as ModificationCallback,
      );
      break;
    }
    case 'update_chart': {
      slide.modifyElement(buildElementSelector(op.target), modify.setChartData(toAutomizerChartData(op.data)));
      break;
    }
    case 'update_table': {
      slide.modifyElement(buildElementSelector(op.target), modify.setTable(toAutomizerTableData({ rows: op.rows })));
      break;
    }
  }
}

function buildElementSelector(target: PatchTarget): FindElementSelector {
  if ('creationId' in target && target.creationId) {
    return { creationId: target.creationId, name: target.elementName ?? '' };
  }
  if (!target.elementName) {
    throw new Error('Patch target requires elementName when creationId is absent');
  }
  return target.elementName;
}

function toAutomizerChartData(data: ChartDataInput): ChartData {
  return {
    series: data.series.map((series) => ({ label: series.name })),
    categories: data.categories.map((category, categoryIndex) => ({
      label: category,
      values: data.series.map((series) => series.values[categoryIndex] ?? null),
    })),
  };
}

function toAutomizerTableData(data: TableDataInput): TableData {
  return {
    body: data.rows.map((row: DomainTableCell[]) => ({
      values: row.map((cell) => cell.text),
    })),
  };
}
