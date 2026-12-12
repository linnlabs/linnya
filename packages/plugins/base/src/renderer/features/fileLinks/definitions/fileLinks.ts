import type { HostFileLocator, JsonValue, LocalFileStatus } from '@app/schemas';
import type { InjectionKey, Ref } from 'vue';

/** 系统文件管理器跟着平台叫：macOS 是访达，Windows 是文件资源管理器。 */
export type FileManagerPlatform = 'mac' | 'windows';

/** 还没查回来时不写任何状态字，免得每次滚动都闪一下“检查中”。 */
export type FileLinkDisplayStatus = LocalFileStatus | { readonly state: 'checking' };

/**
 * 颜色只分几档：正常、次级（磁盘没接、连不上这类“暂时”的事）、警告（权限、位置不允许）、
 * 错误（确实没了）、待确认（唯一需要用户点一下才能继续的状态，用品牌色）。
 */
export type FileLinkTone = 'normal' | 'muted' | 'warning' | 'error' | 'pending';

export type FileLinkIconKind = 'pdf' | 'docx' | 'txt' | 'image' | 'folder' | 'document';

export interface FileLinkPresentation {
  readonly locator: HostFileLocator;
  readonly name: string;
  readonly path: string;
  readonly icon: FileLinkIconKind;
  /** 名字后面的状态字；正常时为空。 */
  readonly caption: string | null;
  /** 列表第二行的说明：为什么、接下来能做什么。 */
  readonly hint: string | null;
  readonly tone: FileLinkTone;
  /** 点名字就交给 Host 打开；其余状态点名字打开这一格的列表。 */
  readonly opensOnClick: boolean;
  readonly status: FileLinkDisplayStatus;
}

export type FileLinkAction =
  | 'open'
  | 'reveal'
  | 'copyPath'
  | 'replace'
  | 'repick'
  | 'recheck'
  | 'confirm'
  | 'remove';

/** 改格子内容的动作；没有写入入口的地方（例如卡片）不出现。 */
export const FILE_LINK_WRITE_ACTIONS: ReadonlySet<FileLinkAction> = new Set(['replace', 'repick', 'remove']);

export type FileLinkMenuItem =
  | { readonly separator: true }
  | {
      readonly separator?: false;
      readonly action: FileLinkAction;
      readonly text: string;
      readonly disabledReason?: string;
      readonly danger?: boolean;
    };

/** 列表第二行的一段：keep 的段（大小、日期、状态字）整段不拆，放不下时整段换到下一行。 */
export interface FileLinkMetaSegment {
  readonly text: string;
  readonly keep: boolean;
  readonly tone?: FileLinkTone;
}

/** 底部提示条与就近说明。text 已按当前语言和平台填好。 */
export interface FileLinkNotice {
  readonly text: string;
  readonly isError: boolean;
}

/** 点“打开”后 Host 说不能直接打开：就近在文件下方说明原因，给“在访达中显示”。 */
export interface FileLinkOpenNotice {
  readonly locator: HostFileLocator;
  readonly anchorEl: HTMLElement;
  readonly title: string;
  readonly body: string | null;
  readonly canReveal: boolean;
}

/** 一格文件所在的记录、版本和当前的文件列表，写回时带上；没有写入入口的地方为 null。 */
export interface FileLinkCellTarget {
  readonly rowId: string;
  readonly columnId: string;
  readonly version: number;
  readonly locators: readonly HostFileLocator[];
}

/** 一列里等用户确认的链接：数量给提示条，地址留给“确认…”在点击当时同步交给 Host。 */
export interface FileLinkPendingColumn {
  readonly columnId: string;
  readonly label: string;
  readonly locators: readonly HostFileLocator[];
}

/** 整批修复的问话与结果，表格自己的对话框按它画。 */
export type FileLinkRepairDialog =
  | {
      readonly step: 'ask';
      readonly fromFolder: string;
      readonly toFolder: string;
      readonly count: number;
    }
  | {
      readonly step: 'result';
      readonly replaced: number;
      readonly notFound: readonly string[];
      readonly canUndo: boolean;
    };

/** 撤销栈里的一格写入；和网格撤销步骤同形，由表格页接进同一个撤销栈。 */
export interface FileLinkUndoCell {
  readonly rowId: string;
  readonly columnId: string;
  readonly beforeValue: JsonValue;
  readonly afterValue: JsonValue;
  readonly baseVersion: number;
  version: number;
}

/**
 * 表格级的文件链接运行时，由表格页提供给格子、详情、卡片、网格的提示条和列菜单注入。
 * 状态只在格子渲染时按需查询：滚出视口的行不会再调用 statusOf，也就不会被查。
 */
export interface FileLinksRuntime {
  /** Host 准入了本机文件链接能力。开发页和没有权限时为 false，格子只显示文件名。 */
  readonly available: boolean;
  readonly platform: FileManagerPlatform;
  /** 读状态；第一次读或已过期时排进下一批查询。 */
  statusOf(locator: HostFileLocator): FileLinkDisplayStatus;
  /** 文件列的拖放、粘贴需要先把接收区登记给 Host，返回清理函数。 */
  bindTransferTarget(element: HTMLElement): () => void;
  /** 以下几项必须在点击或回车的处理函数里同步调用：Host 只认当次的用户手势。 */
  open(locator: HostFileLocator, anchorEl: HTMLElement | null): void;
  reveal(locator: HostFileLocator): void;
  confirm(locators: readonly HostFileLocator[]): void;
  confirmColumn(columnId: string): void;
  pick(kind: 'file' | 'directory', selection: 'single' | 'multiple'): Promise<readonly HostFileLocator[]>;
  /** 必须在原始 drop / paste 事件处理期间调用。 */
  takeTransfer(
    kind: 'drop' | 'paste',
    options?: { readonly fromWorkspaceTree?: boolean }
  ): Promise<readonly HostFileLocator[]>;
  recheck(locators: readonly HostFileLocator[]): void;
  copyPath(locator: HostFileLocator): void;
  /** 改一格的文件列表（移除、换一个、重新选择），写入进撤销栈。 */
  writeCell(target: FileLinkCellTarget, locators: readonly HostFileLocator[]): Promise<boolean>;
  /**
   * 重新选好一个文件后，看同一列还有没有在原文件夹里的链接，有就问要不要一起换。
   * rowId 是刚重新选择的那一行：它自己的写入可能还没落库，整批修复不再碰它。
   */
  offerRepair(request: { readonly columnId: string; readonly rowId: string; readonly from: HostFileLocator; readonly to: HostFileLocator }): void;
  showNotice(notice: FileLinkNotice): void;
  /** 这一列有几个链接等用户确认（列菜单用）。 */
  pendingCount(columnId: string): number;
  /** 底部提示条：操作结果的一句话，以及“这一列有 N 个链接等你确认”。 */
  readonly notice: Readonly<Ref<FileLinkNotice | null>>;
  clearNotice(): void;
  readonly pendingBanner: Readonly<Ref<FileLinkPendingBanner | null>>;
  dismissPendingBanner(columnId: string): void;
}

export interface FileLinkPendingBanner {
  readonly columnId: string;
  readonly label: string;
  readonly count: number;
}

export const fileLinksRuntimeKey: InjectionKey<FileLinksRuntime> = Symbol('base-file-links-runtime');
