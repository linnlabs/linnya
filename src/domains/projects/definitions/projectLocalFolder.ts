/** 项目只登记文件夹的位置。里面的文件不进数据库，清空或删除项目也不动它们。 */
export interface ProjectLocalFolder {
  /** 登记时的真实路径，已解开软链接。 */
  readonly path: string;
  /** 给界面显示的写法，个人目录缩写成 `~`。 */
  readonly displayPath: string;
  /** 原位置的文件夹还在、能读取，并且仍允许使用。 */
  readonly available: boolean;
}

export type ProjectLocalFolderRejection = 'not_found' | 'unreadable' | 'location_not_allowed';

/**
 * 登记的文件夹会成为标准权限下的可写范围，所以写入口只交给桌面界面的请求：
 * 命令行和 Agent 能改它，就等于能给自己扩大可写范围。
 */
export interface ProjectLocalFolders {
  /** 每次运行、每条命令都重新核对磁盘；登记时能用不代表现在还能用。 */
  read(projectId: string): Promise<ProjectLocalFolder | undefined>;
  /** 核对用户选的文件夹；不能用时抛出 ProjectLocalFolderRejectedError。 */
  admit(folderPath: string): Promise<ProjectLocalFolder>;
  /** 传入 admit 返回的路径；null 表示不再使用文件夹。 */
  save(projectId: string, admittedPath: string | null): void;
}

/** 目录事实由 Host 提供，项目模块不直接读磁盘。 */
export interface LocalFolderFileSystemPort {
  resolveDirectory(absolutePath: string): Promise<
    | { readonly status: 'resolved'; readonly canonicalPath: string }
    | { readonly status: 'not_found' | 'not_directory' | 'denied' | 'failed' }
  >;
}

/** 判断一个位置能不能选所需的本机事实。 */
export interface LocalFolderBoundary {
  readonly platform: 'macos' | 'windows';
  readonly homeDirectory: string;
  /** Linnya 自己的数据目录。 */
  readonly dataDirectories: readonly string[];
}
