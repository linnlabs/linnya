import type { DeckSpec, SlideEntry } from '@plugin/slides/shared';
import { alignPresentationPages, type PresentationPageAlignment } from './alignPresentationPages';
import { isPageNumber, presentationPageFingerprints, visualContent } from './presentationPageContent';

type SlideElement = SlideEntry['spec']['elements'][number];

export type PresentationPageDifference =
  | Exclude<PresentationPageAlignment, { kind: 'changed' }>
  | {
      readonly kind: 'changed';
      readonly before: number;
      readonly after: number;
      readonly scope: 'content' | 'background' | 'notes';
      /** 两边各自要圈出的元素，值是它在本页元素里的下标。 */
      readonly beforeElements: readonly number[];
      readonly afterElements: readonly number[];
    };

/** 两版逐页的对应关系，改过的页另给两边各自改了哪些元素。 */
export function comparePresentationPages(before: DeckSpec, after: DeckSpec): readonly PresentationPageDifference[] {
  return alignPresentationPages(
    presentationPageFingerprints(before),
    presentationPageFingerprints(after),
  ).map(row => row.kind === 'changed'
    ? { ...row, ...compareSlides(before.slides[row.before], after.slides[row.after]) }
    : row);
}

function compareSlides(before: SlideEntry, after: SlideEntry): {
  readonly scope: 'content' | 'background' | 'notes';
  readonly beforeElements: readonly number[];
  readonly afterElements: readonly number[];
} {
  // 先去掉完全没变的，再从剩下的里去掉“内容没变、只是挪了位置”的。
  const visible = [before, after].map(slide => slide.spec.elements.filter(element => !isPageNumber(element)));
  const touched = withoutCommon(visible[0], visible[1], element => JSON.stringify(visualContent(element)));
  const edited = withoutCommon(touched[0], touched[1], contentWithoutPosition);
  // 自动排版下，一段文字多一行会把下面的内容整体推下去。全都圈出来就看不出真正改的是哪里，
  // 所以有内容改动时只圈内容改动；整页只有位置变化时才圈挪动的元素。
  const marked = edited[0].length + edited[1].length > 0 ? edited : touched;
  return {
    scope: resolveScope(before, after, touched[0].length + touched[1].length > 0),
    beforeElements: elementIndexes(before, marked[0]),
    afterElements: elementIndexes(after, marked[1]),
  };
}

function resolveScope(before: SlideEntry, after: SlideEntry, elementsChanged: boolean): 'content' | 'background' | 'notes' {
  if (elementsChanged) return 'content';
  if (JSON.stringify(before.spec.background) !== JSON.stringify(after.spec.background)) return 'background';
  return (before.spec.notes ?? '') === (after.spec.notes ?? '') ? 'content' : 'notes';
}

/** 去掉两边都有的元素；同样的元素出现几次就抵消几次。 */
function withoutCommon(
  before: readonly SlideElement[],
  after: readonly SlideElement[],
  readKey: (element: SlideElement) => string,
): readonly [readonly SlideElement[], readonly SlideElement[]] {
  const remaining = new Map<string, number>();
  for (const element of after) {
    const key = readKey(element);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const common = new Map<string, number>();
  const onlyBefore = before.filter(element => {
    const key = readKey(element);
    const count = remaining.get(key) ?? 0;
    if (count === 0) return true;
    remaining.set(key, count - 1);
    common.set(key, (common.get(key) ?? 0) + 1);
    return false;
  });
  const onlyAfter = after.filter(element => {
    const key = readKey(element);
    const count = common.get(key) ?? 0;
    if (count === 0) return true;
    common.set(key, count - 1);
    return false;
  });
  return [onlyBefore, onlyAfter];
}

function contentWithoutPosition(element: SlideElement): string {
  return JSON.stringify(visualContent({ ...element, position: null }));
}

function elementIndexes(slide: SlideEntry, marked: readonly SlideElement[]): readonly number[] {
  const elements: readonly SlideElement[] = slide.spec.elements;
  return marked.map(element => elements.indexOf(element));
}
