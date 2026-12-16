import { nextTick } from 'vue';
import type { CanvasPageCommandSurface as Surface } from '../definitions/canvasPageCommands';
import { readCanvasCardMenuColor } from '../functions/canvasMenuActions';
import type { CanvasPoint } from '@plugin/canvas/shared';
import { readCanvasConnectionMenuPatch } from '../features/connections';
import { canvasText, CanvasUserError } from '../features/localization';
import { readCanvasTagMenuChoice } from '../features/cardTags';
import { readCanvasConvertibleCard, type CanvasTextCard } from '../features/documentConversion';
export function createCanvasPageCommands(options: {
  readSurface(): Surface | null;
  addToConversation(): Promise<void>;
  showDocuments(point?: CanvasPoint): Promise<void>;
  pickImages(point?: CanvasPoint): void;
  saveAsDocument(card: CanvasTextCard): Promise<void>;
}) {
  const commands = new Map<string, (surface: Surface) => void | Promise<unknown>>([
    ['ai', () => options.addToConversation()],
    ['new', surface => surface.createText(surface.context.value?.point)],
    ['document', surface => options.showDocuments(surface.context.value?.point)],
    ['image', surface => options.pickImages(surface.context.value?.point)],
    ['fit', surface => surface.fit()],
    ['edit', surface => surface.edit()],
    ['duplicate', surface => surface.actions.duplicate()],
    ['section', surface => surface.sections.group(surface.selection.ids.value)],
    [
      'new-section',
      surface => {
        // 右键空白处有点击位置，分区放在那里；工具条没有，按工具条插入的落点规则找空地。
        const point = surface.context.value?.point;
        return point
          ? surface.sections.create(point)
          : surface.sections.createInView(size => surface.placeInView(size, true));
      },
    ],
    ['copy', surface => surface.clipboard.copy()],
    ['cut', surface => surface.clipboard.cut()],
    [
      'paste',
      async surface => {
        // 右键位置在菜单关闭后仍要作为粘贴落点，不能改读已离开画布的指针或视口中心。
        const point = surface.context.value?.point;
        surface.closeContext();
        await nextTick();
        await surface.clipboard.triggerPaste(point);
      },
    ],
    ['lock', surface => surface.actions.lock()],
    ['front', surface => surface.actions.layer('front')],
    ['back', surface => surface.actions.layer('back')],
    ['left', surface => surface.actions.align('left')],
    ['center-x', surface => surface.actions.align('center-x')],
    ['right', surface => surface.actions.align('right')],
    ['top', surface => surface.actions.align('top')],
    ['center-y', surface => surface.actions.align('center-y')],
    ['bottom', surface => surface.actions.align('bottom')],
    ['grid', surface => surface.actions.align('grid')],
    ['distribute-x', surface => surface.actions.distribute('horizontal')],
    ['distribute-y', surface => surface.actions.distribute('vertical')],
    ['delete', surface => surface.remove()],
    ['fit-selection', surface => surface.fit(true)],
    [
      'select-all',
      surface =>
        surface.select(
          surface.session.state.snapshot.value?.elements.flatMap(element =>
            element.type === 'edge' ? [] : [element.id]
          ) ?? []
        ),
    ],
    ['arrange', surface => surface.arrange({ algorithm: 'tree', direction: 'right' })],
    ['reverse', surface => surface.connections.reverse()],
    ['label', surface => surface.connections.beginLabel()],
    ['jump-from', surface => surface.locateEndpoint('from')],
    ['jump-to', surface => surface.locateEndpoint('to')],
    [
      'save-as-document',
      surface => {
        // 菜单只在单选文字卡时给出这一项；菜单开着时选区变了就当作过期菜单。
        const card = readCanvasConvertibleCard(surface.selectedCards.value);
        if (!card) throw new CanvasUserError(canvasText('canvas.error.unknownMenuAction'));
        return options.saveAsDocument(card);
      },
    ],
  ]);
  return async (value: string | number | boolean) => {
    const current = options.readSurface();
    if (!current) return;
    const command = typeof value === 'string' ? commands.get(value) : undefined;
    const color = typeof value === 'string' ? readCanvasCardMenuColor(value) : null;
    const tag = typeof value === 'string' ? readCanvasTagMenuChoice(value) : null;
    const patch = typeof value === 'string' ? readCanvasConnectionMenuPatch(value) : null,
      edge = current.connections.selected.value;
    if (color) await current.color(color);
    else if (tag) await current.tags.choose(tag);
    else if (patch && edge) await current.connections.patch(edge, patch);
    else {
      if (!command) throw new CanvasUserError(canvasText('canvas.error.unknownMenuAction'));
      await command(current);
      if (value === 'paste') return;
    }
    current.closeContext();
  };
}
