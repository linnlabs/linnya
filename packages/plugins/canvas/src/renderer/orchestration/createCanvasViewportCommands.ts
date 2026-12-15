import { shallowReadonly, shallowRef } from 'vue';
import type { CanvasViewportCommandsOptions } from './definitions/canvasViewportCommands';
import type {
  CanvasCamera,
  CanvasCardId,
  CanvasElement,
  CanvasElementId,
  CanvasEndpoint,
  CanvasRectangle,
} from '@plugin/canvas/shared';
import { canvasFitCamera } from '../kernel/navigation';
import { canvasRevealCardCamera } from '../functions/canvasRevealCardCamera';
import { canvasFocusCardIds } from '../functions/canvasFocusCardIds';

const MAX_CAMERA_HISTORY = 20;

function camerasClose(a: CanvasCamera, b: CanvasCamera): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < 4 && Math.abs(a.zoom - b.zoom) < 0.005;
}

function zoomCameraAroundCenter(
  camera: { readonly x: number; readonly y: number; readonly zoom: number },
  value: number,
  width: number,
  height: number
) {
  const zoom = Math.max(0.02, Math.min(4, value));
  if (width <= 0 || height <= 0 || camera.zoom <= 0) return { ...camera, zoom };
  const cx = width / 2,
    cy = height / 2,
    scale = zoom / camera.zoom;
  return { x: cx - (cx - camera.x) * scale, y: cy - (cy - camera.y) * scale, zoom };
}

function createCameraHistory() {
  const stack: CanvasCamera[] = [];
  const canGoBack = shallowRef(false);
  return {
    canGoBack: shallowReadonly(canGoBack),
    push(camera: CanvasCamera) {
      const top = stack[stack.length - 1];
      if (top && camerasClose(top, camera)) return;
      stack.push(camera);
      if (stack.length > MAX_CAMERA_HISTORY) stack.shift();
      canGoBack.value = true;
    },
    pop(): CanvasCamera | undefined {
      const previous = stack.pop();
      canGoBack.value = stack.length > 0;
      return previous;
    },
  };
}

function collectLocateRectangles(
  elements: readonly CanvasElement[],
  ids: readonly CanvasElementId[],
  readEdgeGeometry: CanvasViewportCommandsOptions['kernel']['readEdgeGeometry']
): CanvasRectangle[] {
  const selected = new Set(ids);
  return elements
    .filter(element => selected.has(element.id))
    .flatMap<CanvasRectangle>(element =>
      element.type !== 'edge'
        ? [element]
        : (readEdgeGeometry(element.id)?.points.map(point => ({ ...point, width: 1, height: 1 })) ??
          [])
    );
}

/**
 * 把一组矩形整体放进舞台没被命令条、底栏盖住的那一块时的相机。
 * 定位（动画飞过去）与适应视图（直接跳）共用，免得两处各自量舞台、各自漏掉浮层。
 */
function fittedCamera(
  options: Pick<CanvasViewportCommandsOptions, 'kernel' | 'readInsets'>,
  rectangles: readonly CanvasRectangle[]
) {
  const { clientWidth: width, clientHeight: height } = options.kernel.canvas;
  return canvasFitCamera(rectangles, { width, height }, options.readInsets());
}

export function createCanvasViewportCommands(options: CanvasViewportCommandsOptions) {
  const history = createCameraHistory();
  const update = () => {
    options.setCamera(options.kernel.readCamera());
    options.refresh();
  };
  const revealRectangle = (card: CanvasRectangle) => {
    options.kernel.setCamera(
      canvasRevealCardCamera({
        card,
        camera: options.kernel.readCamera(),
        width: options.kernel.canvas.clientWidth,
        height: options.kernel.canvas.clientHeight,
        insets: options.readInsets(),
      })
    );
    update();
  };
  const fly = (rectangles: readonly CanvasRectangle[], recordHistory = true) => {
    const camera = fittedCamera(options, rectangles);
    if (camera) {
      if (recordHistory && !camerasClose(options.kernel.readCamera(), camera))
        history.push(options.kernel.readCamera());
      options.kernel.animateCamera(camera, 320);
      update();
    }
  };
  const locate = (ids: readonly CanvasElementId[]) => {
    options.kernel.finishTransitions(canvasFocusCardIds(options.elements(), ids));
    fly(collectLocateRectangles(options.elements(), ids, options.kernel.readEdgeGeometry));
  };
  return {
    locate,
    revealRectangle,
    canGoBack: history.canGoBack,
    goBack() {
      const previous = history.pop();
      if (!previous) return;
      options.kernel.animateCamera(previous, 260);
      update();
    },
    reveal(id: CanvasCardId) {
      const card = options.cards().find(candidate => candidate.id === id);
      if (!card) return;
      options.kernel.finishTransitions([id]);
      revealRectangle(card);
    },
    async selectContext(input: {
      readonly id: CanvasCardId | null;
      readonly edgeId?: Extract<CanvasElement, { type: 'edge' }>['id'] | null;
    }) {
      if (input.edgeId) return options.selectEdge(input.edgeId);
      if (input.id && !options.selected().some(card => card.id === input.id))
        return options.select([input.id]);
      return input.id ? true : options.select([]);
    },
    locateEndpoint(endpoint: CanvasEndpoint | null) {
      if (!endpoint) return;
      if (endpoint.kind === 'card') {
        locate([endpoint.cardId]);
        return;
      }
      const camera = options.kernel.readCamera();
      const target = {
        ...camera,
        x: options.kernel.canvas.clientWidth / 2 - endpoint.x * camera.zoom,
        y: options.kernel.canvas.clientHeight / 2 - endpoint.y * camera.zoom,
      };
      if (!camerasClose(camera, target)) history.push(camera);
      options.kernel.animateCamera(target, 320);
      update();
    },
    zoom(value: number) {
      const { clientWidth, clientHeight } = options.kernel.canvas;
      options.kernel.setCamera(
        zoomCameraAroundCenter(options.kernel.readCamera(), value, clientWidth, clientHeight)
      );
      update();
    },
    fit(onlySelected = false) {
      const cards = onlySelected ? options.selected() : options.cards();
      if (cards.length) {
        history.push(options.kernel.readCamera());
        options.kernel.finishTransitions(cards.map(card => card.id));
        const camera = fittedCamera(options, cards);
        if (camera) options.kernel.setCamera(camera);
        update();
      }
    },
    focus: () => options.kernel.canvas.focus(),
    async focusRectangle(bounds: CanvasRectangle, ids: readonly CanvasCardId[] = []) {
      if (await options.select(ids)) {
        options.kernel.finishTransitions(ids);
        fly([bounds]);
      }
    },
    async focusElements(ids: readonly CanvasElementId[]) {
      const id = ids[0],
        element = options.elements().find(element => element.id === id);
      if (!element) return;
      const selected =
        element.type === 'edge'
          ? await options.selectEdge(element.id)
          : await options.select([element.id]);
      if (selected) locate(ids);
    },
  };
}
