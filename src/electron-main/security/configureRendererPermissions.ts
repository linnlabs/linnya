/**
 * @file configureRendererPermissions.ts
 * @description 在所有桌面平台安装统一的渲染进程权限策略，并只在 macOS 请求麦克风系统授权。
 */

import { errorToString } from '@linnya/foundation';
import { shouldAllowRendererPermission } from './rendererPermissionPolicy';

export interface RendererPermissionSession {
  setPermissionRequestHandler(
    handler: (
      permission: string,
      details: unknown,
      callback: (granted: boolean) => void,
    ) => void,
  ): void;
  setPermissionCheckHandler(handler: (permission: string) => boolean): void;
}

export interface DesktopMediaAccessPreferences {
  getMediaAccessStatus(mediaType: 'microphone'): string;
  askForMediaAccess(mediaType: 'microphone'): Promise<boolean>;
}

export interface RendererPermissionLogger {
  info(message: string): void;
  warn(message: string): void;
}

export function configureRendererPermissions(input: {
  readonly platform: NodeJS.Platform;
  readonly session: RendererPermissionSession;
  readonly systemPreferences: DesktopMediaAccessPreferences;
  readonly logger: RendererPermissionLogger;
}): void {
  // Windows/Linux 的麦克风授权由 Chromium 与操作系统在 getUserMedia 时处理，
  // 只有 macOS 需要通过 systemPreferences 提前请求系统级授权。
  if (input.platform === 'darwin') {
    try {
      const status = input.systemPreferences.getMediaAccessStatus('microphone');
      input.logger.info(`[Main Process] 当前麦克风权限: ${status}`);
      if (status !== 'granted') {
        // 系统弹窗可能一直无人处理，不能挡住 App Server 启动。
        void input.systemPreferences.askForMediaAccess('microphone').then(
          granted => input.logger.info(`[Main Process] askForMediaAccess 返回: ${granted}`),
          error => input.logger.warn('[Main Process] 请求麦克风权限时出错: ' + errorToString(error)),
        );
      }
    } catch (error) {
      input.logger.warn('[Main Process] 请求麦克风权限时出错: ' + errorToString(error));
    }
  }

  try {
    input.session.setPermissionRequestHandler((permission, details, callback) => {
      if (shouldAllowRendererPermission(permission)) {
        input.logger.info(`[Permission] 允许 ${permission} 权限: ` + JSON.stringify(details));
        callback(true);
        return;
      }
      // 未声明权限在所有平台统一默认拒绝，不能依赖 Electron 的默认放行。
      callback(false);
    });
    input.session.setPermissionCheckHandler(permission => shouldAllowRendererPermission(permission));
  } catch (error) {
    input.logger.warn('[Main Process] 设置 renderer permission handler 出错: ' + errorToString(error));
  }
}
