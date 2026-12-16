import { describe, expect, it, vi } from 'vitest';

import {
  configureRendererPermissions,
  type DesktopMediaAccessPreferences,
  type RendererPermissionLogger,
  type RendererPermissionSession,
} from './configureRendererPermissions';

function createPermissionSession() {
  let requestHandler:
    | ((permission: string, details: unknown, callback: (granted: boolean) => void) => void)
    | undefined;
  let checkHandler: ((permission: string) => boolean) | undefined;

  const session: RendererPermissionSession = {
    setPermissionRequestHandler(handler) {
      requestHandler = handler;
    },
    setPermissionCheckHandler(handler) {
      checkHandler = handler;
    },
  };

  return {
    session,
    request(permission: string, details: unknown = {}): boolean {
      if (!requestHandler) throw new Error('权限请求处理器未安装');
      let granted: boolean | undefined;
      requestHandler(permission, details, value => {
        granted = value;
      });
      if (granted === undefined) throw new Error('权限请求处理器未回调');
      return granted;
    },
    check(permission: string): boolean {
      if (!checkHandler) throw new Error('权限检查处理器未安装');
      return checkHandler(permission);
    },
  };
}

function createLogger(): RendererPermissionLogger & { readonly entries: string[] } {
  const entries: string[] = [];
  return {
    entries,
    info(message) {
      entries.push(message);
    },
    warn(message) {
      entries.push(message);
    },
  };
}

describe('Desktop renderer permission setup', () => {
  it.each(['win32', 'linux'] as const)(
    '%s 安装权限处理器并按策略放行或拒绝，不请求 macOS 麦克风授权',
    platform => {
      const permissions = createPermissionSession();
      const statusCalls: string[] = [];
      const askCalls: string[] = [];
      const systemPreferences: DesktopMediaAccessPreferences = {
        getMediaAccessStatus(mediaType) {
          statusCalls.push(mediaType);
          return 'not-determined';
        },
        askForMediaAccess(mediaType) {
          askCalls.push(mediaType);
          return Promise.resolve(true);
        },
      };

      configureRendererPermissions({
        platform,
        session: permissions.session,
        systemPreferences,
        logger: createLogger(),
      });

      expect(permissions.request('media', { mediaTypes: ['audio'] })).toBe(true);
      expect(permissions.request('clipboard-sanitized-write')).toBe(true);
      expect(permissions.request('clipboard-read')).toBe(false);
      expect(permissions.request('notifications')).toBe(false);
      expect(permissions.check('audioCapture')).toBe(true);
      expect(permissions.check('geolocation')).toBe(false);
      expect(statusCalls).toEqual([]);
      expect(askCalls).toEqual([]);
    },
  );

  it('macOS 保留权限处理器，并在麦克风未授权时发起系统授权请求', async () => {
    const permissions = createPermissionSession();
    const statusCalls: string[] = [];
    const askCalls: string[] = [];
    const logger = createLogger();
    const systemPreferences: DesktopMediaAccessPreferences = {
      getMediaAccessStatus(mediaType) {
        statusCalls.push(mediaType);
        return 'not-determined';
      },
      askForMediaAccess(mediaType) {
        askCalls.push(mediaType);
        return Promise.resolve(true);
      },
    };

    configureRendererPermissions({
      platform: 'darwin',
      session: permissions.session,
      systemPreferences,
      logger,
    });
    await Promise.resolve();

    expect(permissions.request('media', { mediaTypes: ['audio'] })).toBe(true);
    expect(permissions.check('clipboard-read')).toBe(false);
    expect(statusCalls).toEqual(['microphone']);
    expect(askCalls).toEqual(['microphone']);
    expect(logger.entries).toContain('[Main Process] askForMediaAccess 返回: true');
  });

  it('macOS 麦克风已授权时不重复请求系统授权', () => {
    const permissions = createPermissionSession();
    const askForMediaAccess = vi.fn<DesktopMediaAccessPreferences['askForMediaAccess']>();
    const systemPreferences: DesktopMediaAccessPreferences = {
      getMediaAccessStatus: () => 'granted',
      askForMediaAccess,
    };

    configureRendererPermissions({
      platform: 'darwin',
      session: permissions.session,
      systemPreferences,
      logger: createLogger(),
    });

    expect(askForMediaAccess).not.toHaveBeenCalled();
  });

  it('麦克风系统授权异常不阻止权限处理器安装', () => {
    const permissions = createPermissionSession();
    const logger = createLogger();
    const systemPreferences: DesktopMediaAccessPreferences = {
      getMediaAccessStatus() {
        throw new Error('system preferences unavailable');
      },
      askForMediaAccess: () => Promise.resolve(false),
    };

    configureRendererPermissions({
      platform: 'darwin',
      session: permissions.session,
      systemPreferences,
      logger,
    });

    expect(permissions.request('media', { mediaTypes: ['audio'] })).toBe(true);
    expect(permissions.check('clipboard-read')).toBe(false);
    expect(logger.entries.some(entry => entry.includes('system preferences unavailable'))).toBe(true);
  });
});
