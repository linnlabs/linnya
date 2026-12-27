/**
 * @file src/types/electron-api.d.ts
 *
 * Electron API 全局类型定义
 * 为渲染进程中的 window.electronAPI 提供类型支持
 *
 * @remarks
 * 此文件与 apps/renderer/shared/types/fs.ts 中的类型定义保持一致
 */

// 引入共享类型定义
import type {
  DocumentData,
  ListDirectoryResult,
  OperationResult,
  SaveFileResult,
  CreateResult,
  RenameResult,
  MoveResult,
  RenamePayload,
  ItemDeletedPayload,
  ItemMovedPayload,
  FileContentLoadedPayload,
  InitialStatePayload,
} from '../../apps/renderer/shared/types/fs';
import type {
  PluginDiagnosticView,
  PluginInstallProgressEvent,
  PluginOperationFailure,
  PluginRemoteCatalogResult,
  PluginStateView,
  PluginRemoteInstallResult,
  PluginRemoteUpdateCheckResult,
  PluginStoreDetail,
  PluginStoreListData,
  UserFacingMessage,
  WorkspaceMutationEvent,
} from '@app/schemas';
import type {
  AppUpdateCheckResult,
  AppUpdateInstallRequest,
  AppUpdateInstallResult,
  AppUpdateState,
} from '../shared/update/definitions/updateMessage';
import type { AppServerHealthState } from '../shared/app-server-health/definitions/appServerHealthMessage';
import type { CommandPermissionSettingsUpdateV1 } from '@app/schemas/commands';
import type {
  WindowCloseDecision,
  WindowCloseDecisionRequestMessage,
  WindowClosePreparationResult,
  WindowCloseRequestId,
  WindowCloseRequestMessage,
} from '../shared/app-lifecycle/definitions/windowCloseProtocol';
import type { LinnyaLocale } from '@linnya/plugin-host-contract/renderer/localization';
import type { MainWindowThemePreference } from '../shared/app-lifecycle/definitions/mainWindowPresentation';

interface SystemOperationFailureFields {
  error?: string;
  userMessage?: UserFacingMessage;
}

type MediaOperationFailureFields = SystemOperationFailureFields;

interface SelectImageDialogOptions {
  title?: string;
  imageFilterName?: string;
}

interface EmbedImageResult extends MediaOperationFailureFields {
  success: boolean;
  locator?: string;
  fileName?: string;
  fileSize?: number;
}

interface ExportFileDialogOptions {
  fileType: string;
  title?: string;
  buttonLabel?: string;
  filterName?: string;
}

interface ExportPdfDialogOptions {
  htmlContent: string;
  title?: string;
  buttonLabel?: string;
  filterName?: string;
}

interface ExportIpcResult extends MediaOperationFailureFields {
  success: boolean;
  cancelled?: boolean;
  filePath?: string;
}

declare global {
  interface Window {
    linnyaMedia: {
      buildImageUrl: (filePath: string) => string;
      buildGeneratedImageUrl: (imagePath: string) => string;
      buildConversationImageUrl: (request: import('@app/schemas').ConversationFileImageRequest) => string;
      buildAudioUrl: (filePath: string) => string;
      getFileName: (filePath: string) => string;
    };

    electronAPI: {
      developmentRecording?: import('../shared/development-recording/definitions/recordingControl').DevelopmentRecordingControl;
      perfObservabilityEnabled?: true;
      'document-references:deletion-preview': (request: {
        nodeIds: readonly string[];
      }) => Promise<unknown>;
      'document-references:search': (request: {
        projectId: string;
        keyword: string;
        limit?: number;
      }) => Promise<unknown>;
      'document-references:backlinks': (
        request: import('@app/schemas').DocumentBacklinksRequest
      ) => Promise<unknown>;
      'document-references:occurrences': (request: {
        projectId: string;
        documentId: string;
      }) => Promise<unknown>;
      'document-references:link-mention': (
        request: import('@app/schemas').DocumentMentionLinkRequest
      ) => Promise<unknown>;
      'document-references:resolve': (request: {
        projectId: string;
        documentId: string;
      }) => Promise<unknown>;
      'markdown-block-extraction:preview': (
        request: import('@app/schemas').MarkdownBlockExtractionRequest
      ) => Promise<unknown>;
      'markdown-block-extraction:extract': (
        request: import('@app/schemas').MarkdownBlockExtractionCommit
      ) => Promise<unknown>;
      'document-preview:types': () => Promise<unknown>;
      'document-preview:read': (
        request: import('@app/schemas').DocumentPreviewRequest
      ) => Promise<unknown>;
      'document-preview:read-image': (
        request: import('@app/schemas').DocumentPreviewImageRequest
      ) => Promise<unknown>;
      'markdown-images:resolve-files': (
        request: import('@app/schemas').MarkdownImageFilesRequest
      ) => Promise<unknown>;
      'document-history:list': (request: { documentId: string }) => Promise<unknown>;
      'document-history:restore': (
        request: import('@app/schemas').DocumentVersionRestoreRequest
      ) => Promise<unknown>;
      'document-comments:list': (
        request: import('@app/schemas').DocumentCommentListRequest
      ) => Promise<unknown>;
      'document-comments:apply': (
        request: import('@app/schemas').DocumentCommentApplyRequest
      ) => Promise<unknown>;
      'document-comments:agent-runs:list': (
        request: import('@app/schemas').DocumentCommentAgentRunsListRequest
      ) => Promise<unknown>;
      'document-comments:agent-runs:start': (
        request: import('@app/schemas').DocumentCommentAgentRunsStartRequest
      ) => Promise<unknown>;
      'document-comments:agent-runs:stop': (
        request: import('@app/schemas').DocumentCommentAgentRunsStopRequest
      ) => Promise<unknown>;
      requestConversationCommandPermission: (
        request: import('@app/schemas/commands').ConversationCommandPermissionRequest,
      ) => Promise<unknown>;
      onConversationCommandPermissionChanged: (callback: () => void) => () => void;
      readCommandPermissionSettings: () => Promise<unknown>;
      updateCommandPermissionSettings: (
        update: CommandPermissionSettingsUpdateV1
      ) => Promise<unknown>;
      openCommandApprovalPage: () => Promise<unknown>;
      replyToCommandApproval: (submission: unknown) => Promise<unknown>;
      onCommandApprovalChanged: (callback: (event: unknown) => void) => () => void;
      openCommandCardControlPage: (request: unknown) => Promise<unknown>;
      closeCommandCardControlPage: (request: unknown) => Promise<unknown>;
      cancelCommandFromCard: (submission: unknown) => Promise<unknown>;
      submitCommandProtectedInput: (submission: unknown) => Promise<unknown>;
      onCommandCardControlChanged: (callback: (event: unknown) => void) => () => void;
      /**
       * 通用 IPC invoke（带 preload 白名单 gate）
       *
       * 中文说明：
       * - 阶段0新增 Telemetry/DeepResearch 等能力会优先走 invoke，以避免给 window 注入过多专用方法；
       * - 返回值类型由具体 channel 决定，这里统一用 unknown 表达，调用方需自行做结构化校验（禁止 any）。
       */
      invoke: (channel: string, data?: unknown) => Promise<unknown> | undefined;
      on: (channel: string, callback: (payload: unknown) => void) => (() => void) | undefined;
      installGenerationConfirmation: (present: (prompt: import('@app/schemas').GenerationPrompt, confirmUserAction: () => boolean) => Promise<import('@app/schemas').GenerationDecision['answer']>) => void;
      invokePluginClaimRevocation: (pluginId: string, channel: string, target: import('@app/schemas').RecordClaimRevocationTargets, payload: unknown) => Promise<unknown>;
      createLocalFileLinks: (admission: string) => {
        port: import('@linnya/plugin-host-contract/renderer/localFileLinks').LocalFileLinksPort;
        revoke(): void;
      };
      invokePluginGeneration: (pluginId: string, channel: string, payload: unknown) => Promise<unknown>;
      'plugin:invoke': (pluginId: string, channel: string, payload: unknown) => Promise<unknown>;
      'plugin:onPush': (
        pluginId: string,
        channel: string,
        callback: (payload: unknown) => void
      ) => (() => void) | undefined;

      // File system & state sync
      notifyMainReadyForState: () => void;
      onInitialStateReady: (callback: (state: InitialStatePayload) => void) => () => void;
      getInitialState: () => Promise<any>;

      // File operations
      onFileContentLoaded: (callback: (data: FileContentLoadedPayload) => void) => () => void;
      onPathUpdated: (callback: (payload: RenamePayload) => void) => () => void;
      onError: (callback: (errorMessage: string) => void) => () => void;
      openFile: () => void;
      saveFile: (filePath: string, data: DocumentData) => Promise<SaveFileResult>;
      requestSaveFileAs: (data: DocumentData) => void;
      onSaveSuccess: (callback: (filePath: string) => void) => () => void;

      // Directory operations
      listDirectory: (dirPath: string | null) => Promise<ListDirectoryResult>;
      openFileByPath: (filePath: string) => Promise<OperationResult>;
      createDirectory: (dirPath: string) => Promise<CreateResult>;
      createEmptyFile: (filePath: string, initialContent: DocumentData) => Promise<CreateResult>;
      deleteItem: (itemPath: string) => Promise<OperationResult>;
      renameItem: (oldPath: string, newName: string) => Promise<RenameResult>;
      moveItem: (sourcePath: string, targetFolderPath: string) => Promise<MoveResult>;
      onTriggerRename: (callback: (itemPath: string) => void) => () => void;
      onTriggerDelete: (callback: (itemPath: string) => void) => () => void;
      onItemDeleted: (callback: (payload: ItemDeletedPayload) => void) => () => void;
      onItemMoved: (callback: (payload: ItemMovedPayload) => void) => () => void;

      // Window operations
      windowAction: (action: 'minimize' | 'maximize' | 'close') => void;
      onWindowMaximizedState: (callback: (isMaximized: boolean) => void) => () => void;
      onWindowFocusState: (callback: (focused: boolean) => void) => () => void;
      syncWindowLocale: (locale: LinnyaLocale) => void;
      syncWindowThemePreference: (preference: MainWindowThemePreference) => void;
      markWindowFirstPaintReady: () => void;
      onWindowRendererRecovered: (callback: () => void) => () => void;
      onWindowCloseRequest: (callback: (request: WindowCloseRequestMessage) => void) => () => void;
      markWindowCloseRendererReady: () => void;
      completeWindowClosePreparation: (
        requestId: WindowCloseRequestId,
        result: WindowClosePreparationResult
      ) => void;
      onWindowCloseDecisionRequest: (
        callback: (request: WindowCloseDecisionRequestMessage) => void
      ) => () => void;
      onWindowCloseDecisionDismiss: (callback: (requestId: WindowCloseRequestId) => void) => () => void;
      markWindowCloseDecisionPresented: (requestId: WindowCloseRequestId) => void;
      resolveWindowCloseDecision: (requestId: WindowCloseRequestId, decision: WindowCloseDecision) => void;

      // Image operations
      selectImage: () => Promise<
        { success: boolean; filePath?: string } & MediaOperationFailureFields
      >;
      myAppSelectImageDialog: (options?: SelectImageDialogOptions) => Promise<
        {
          canceled: boolean;
          filePaths?: string[];
        } & MediaOperationFailureFields
      >;
      embedImageBytes: (request: {
        documentNodeId: string;
        bytes: ArrayBuffer;
        ext: string;
        fileName?: string;
      }) => Promise<EmbedImageResult>;
      pickAndEmbedImage: (request: {
        documentNodeId: string;
        title?: string;
        imageFilterName?: string;
      }) => Promise<
        {
          canceled: boolean;
        } & EmbedImageResult
      >;
      loadImageAsDataURL: (filePath: string) => Promise<
        {
          success: boolean;
          dataUrl?: string;
          fileName?: string;
          fileSize?: number;
        } & MediaOperationFailureFields
      >;
      statImageFile: (filePath: string) => Promise<
        {
          success: boolean;
          size?: number;
          mtimeMs?: number;
        } & MediaOperationFailureFields
      >;
      // Audio operations
      saveAudioFile: (
        audioDataBuffer: ArrayBuffer,
        mimeType: string
      ) => Promise<
        {
          success: boolean;
          filePath?: string;
        } & MediaOperationFailureFields
      >;
      loadAudioFileAsDataURL: (filePath: string) => Promise<
        {
          success: boolean;
          dataUrl?: string;
        } & MediaOperationFailureFields
      >;

      // File info and operations
      getFileSize: (filePath: string) => Promise<
        {
          success: boolean;
          size?: number;
        } & MediaOperationFailureFields
      >;
      showItemInFolder: (filePath: string) => Promise<
        {
          success: boolean;
        } & SystemOperationFailureFields
      >;
      inbox: ReturnType<typeof import('../electron-main/preload/modules/inbox-preload').buildInboxPreloadApi>;
      scheduledTasks: ReturnType<typeof import('../electron-main/preload/modules/scheduled-tasks-preload').buildScheduledTasksPreloadApi>;
      customAgents: ReturnType<typeof import('../electron-main/preload/modules/custom-agents-preload').buildCustomAgentsPreloadApi>;
      conversationAttention: ReturnType<typeof import('../electron-main/preload/modules/conversation-attention-preload').buildConversationAttentionPreloadApi>;
      markdownRevisionSettings: ReturnType<typeof import('../electron-main/preload/modules/markdown-revision-settings-preload').buildMarkdownRevisionSettingsPreloadApi>;
      agentSkillSetup: ReturnType<typeof import('../electron-main/preload/modules/agent-skill-setup-preload').buildAgentSkillSetupPreloadApi>;
      listConversationRunDocumentChanges: (
        request: import('@app/schemas').ConversationRunDocumentChangesRequest
      ) => Promise<unknown>;
      readProjectOverview: (
        request: import('@app/schemas').ProjectOverviewRequest
      ) => Promise<unknown>;
      projectSavedFilters: (
        request: import('@app/schemas').ProjectSavedFiltersRequest
      ) => Promise<unknown>;
      matchProjectFields: (
        request: import('@app/schemas').ProjectOverviewMatchRequest
      ) => Promise<unknown>;
      setProjectField: (
        request: import('@app/schemas').ProjectOverviewSetFieldRequest
      ) => Promise<unknown>;
      manageProjectTrash: (request: import('@app/schemas').ProjectTrashRequest) => Promise<import('@app/schemas').ProjectTrashResult>;
      manageSemanticSchema: (
        request: import('@app/schemas').SemanticSchemaManageRequest
      ) => Promise<unknown>;
      resolveConversationFileLink: (
        request: import('@app/schemas').ConversationFileLinkResolveRequest
      ) => Promise<
        import('@app/schemas').OperationResult<
          import('@app/schemas').ConversationFileLinkResolution
        >
      >;
      openConversationFileLink: (
        request: import('@app/schemas').ConversationFileLinkOpenRequest
      ) => Promise<import('@app/schemas').OperationResult<import('@app/schemas').ConversationFileLinkOpenResult>>;
      revealConversationFileLink: (
        request: import('@app/schemas').ConversationFileLinkRevealRequest
      ) => Promise<import('@app/schemas').OperationResult<void>>;
      getElectronProcessMemory: () => Promise<import('@app/schemas').ElectronProcessMemoryResponse>;
      triggerWindowPaste: () => Promise<import('@app/schemas').WindowPasteResult>;

      /**
       * 使用系统默认浏览器打开外部链接
       *
       * 中文说明：
       * - 主进程会限制协议（仅允许 http/https），避免打开危险协议。
       */
      openExternalUrl: (
        url: string
      ) => Promise<{ success: boolean } & SystemOperationFailureFields>;

      // File export
      exportFile: (
        defaultFileName: string,
        content: unknown,
        options: string | ExportFileDialogOptions
      ) => Promise<ExportIpcResult>;
      exportPDF: (
        defaultFileName: string,
        payload: string | ExportPdfDialogOptions
      ) => Promise<ExportIpcResult>;
      requestExportArtifactTarget: (
        request: import('@linnya/plugin-host-contract/renderer/exportArtifact').ExportArtifactTargetRequest
      ) => Promise<
        import('@linnya/plugin-host-contract/renderer/exportArtifact').ExportArtifactTargetResult
      >;
      /**
       * 打开“选择文件”对话框
       * 中文说明：返回结构对齐 Electron 的 showOpenDialog 返回值
       */
      openFileDialog: (options: unknown) => Promise<
        {
          success: boolean;
          data?: { canceled: boolean; filePaths: string[] };
        } & MediaOperationFailureFields
      >;
      /**
       * 打开“选择目录”对话框
       * 中文说明：返回结构对齐 Electron 的 showOpenDialog 返回值
       */
      openDirectoryDialog: (options: unknown) => Promise<
        {
          success: boolean;
          data?: { canceled: boolean; filePaths: string[] };
        } & MediaOperationFailureFields
      >;
      /**
       * 批量导出到目录：主进程负责文件写入与重名处理
       */
      exportFilesToDirectory: (payload: {
        directoryPath: string;
        files: Array<{ fileName: string; content: string }>;
      }) => Promise<
        {
          success: boolean;
          data?: { writtenPaths: string[] };
        } & MediaOperationFailureFields
      >;
      onWorkspaceMutation: (callback: (event: WorkspaceMutationEvent) => void) => () => void;

      // Model registry
      getModels: () => Promise<any>;
      updateModels: (models: any) => Promise<any>;

      // App update（状态由 Main 唯一持有）
      appUpdate: {
        getState: () => Promise<AppUpdateState>;
        check: () => Promise<AppUpdateCheckResult>;
        download: () => Promise<void>;
        cancelDownload: () => Promise<void>;
        install: (request: AppUpdateInstallRequest) => Promise<AppUpdateInstallResult>;
        acknowledgeInstalled: () => Promise<void>;
        onState: (callback: (state: AppUpdateState) => void) => () => void;
      };

      // 后台服务状态（Main 唯一持有）
      appServerHealth: {
        getState: () => Promise<AppServerHealthState>;
        restart: () => Promise<void>;
        openLogFolder: () => Promise<void>;
        onState: (callback: (state: AppServerHealthState) => void) => () => void;
      };

      // Plugin state
      plugins: {
        list: () => Promise<
          { success: true; data: PluginStateView[] } | { success: false; error?: PluginOperationFailure }
        >;
        storeList: () => Promise<
          { success: true; data: PluginStoreListData } | { success: false; error?: PluginOperationFailure }
        >;
        /** 已验签 catalog 的商店条目；来源未开放时为 disabled（不发请求），失败时为 unavailable。 */
        remoteCatalog: () => Promise<{ success: true; data: PluginRemoteCatalogResult }>;
        getDetail: (
          pluginId: string
        ) => Promise<
          { success: true; data: PluginStoreDetail } | { success: false; error?: PluginOperationFailure }
        >;
        diagnostics: () => Promise<
          | { success: true; data: readonly PluginDiagnosticView[] }
          | { success: false; error?: PluginOperationFailure }
        >;
        rendererEntries: () => Promise<unknown>;
        checkRemoteUpdate: (
          pluginId: string
        ) => Promise<
          | { success: true; data: PluginRemoteUpdateCheckResult }
          | { success: false; error?: PluginOperationFailure }
        >;
        installFromRemote: (
          pluginId: string
        ) => Promise<
          { success: true; data: PluginRemoteInstallResult } | { success: false; error?: PluginOperationFailure }
        >;
        installBundled: (
          pluginId: string
        ) => Promise<
          { success: true; data: PluginRemoteInstallResult } | { success: false; error?: PluginOperationFailure }
        >;
        uninstall: (
          pluginId: string,
          options?: { deleteData?: boolean }
        ) => Promise<{ success: boolean; error?: PluginOperationFailure; data?: { releasedBytes?: number; cleanupIncomplete?: boolean } }>;
        cleanupData: (
          pluginId: string
        ) => Promise<{ success: boolean; data?: { releasedBytes: number }; error?: PluginOperationFailure }>;
        stopCleanup: (
          pluginId: string
        ) => Promise<{ success: boolean; error?: PluginOperationFailure }>;
        /** 只在下载阶段生效；没有正在下载的安装时 cancelled 为 false。 */
        cancelRemoteInstall: (
          pluginId: string
        ) => Promise<{ success: true; data: { cancelled: boolean } } | { success: false; error?: PluginOperationFailure }>;
        setDataMeasurementPaused: (
          pluginId: string,
          paused: boolean
        ) => Promise<{ success: boolean; error?: PluginOperationFailure }>;
        revealData: (
          pluginId: string
        ) => Promise<{ success: boolean; error?: PluginOperationFailure }>;
        setEnabled: (
          pluginId: string,
          enabled: boolean
        ) => Promise<{ success: boolean; error?: PluginOperationFailure }>;
        onChanged: (callback: () => void) => () => void;
        onDataChanged: (callback: (pluginId: string) => void) => () => void;
        onInstallProgress: (callback: (event: PluginInstallProgressEvent) => void) => () => void;
      };
    };
  }
}

export {};
