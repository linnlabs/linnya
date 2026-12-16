import type { createCanvasSurface } from '../orchestration/createCanvasSurface';

type Surface = Awaited<ReturnType<typeof createCanvasSurface>>;
/** 菜单只获得已存在的表面动作，不获得kernel或存储写入口。 */
export interface CanvasPageCommandSurface
  extends Pick<
    Surface,
    | 'context'
    | 'placeInView'
    | 'createText'
    | 'fit'
    | 'edit'
    | 'remove'
    | 'select'
    | 'arrange'
    | 'locateEndpoint'
    | 'closeContext'
    | 'color'
    | 'selectedCards'
  > {
  readonly actions: Pick<
    Surface['actions'],
    'duplicate' | 'lock' | 'layer' | 'align' | 'distribute'
  >;
  readonly clipboard: Pick<Surface['clipboard'], 'copy' | 'cut' | 'paste' | 'triggerPaste'>;
  readonly connections: Pick<
    Surface['connections'],
    'selected' | 'patch' | 'reverse' | 'beginLabel'
  >;
  readonly session: { readonly state: Pick<Surface['session']['state'], 'snapshot'> };
  readonly sections: Pick<Surface['sections'], 'group' | 'create' | 'createInView'>;
  readonly tags: Pick<Surface['tags'], 'choose'>;
  readonly selection: { readonly ids: Pick<Surface['selection']['ids'], 'value'> };
}
/** 右键菜单读右键点、选中与标签菜单；只能关闭菜单，动作交回页面统一执行。 */
export interface CanvasContextMenuSurface
  extends Pick<Surface, 'contextPoint' | 'camera' | 'selectedCards' | 'readonly' | 'closeContext'> {
  readonly selection: { readonly ids: Pick<Surface['selection']['ids'], 'value'> };
  readonly connections: Pick<Surface['connections'], 'selected'>;
  readonly tags: Pick<Surface['tags'], 'menu'>;
}
