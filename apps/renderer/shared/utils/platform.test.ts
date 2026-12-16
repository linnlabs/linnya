import { afterEach, describe, expect, it } from 'vitest';
import {
  isMacPlatform,
  isMacUserAgent,
  isWindowsPlatform,
  isWindowsUserAgent,
  resolveFileManagerPlatform,
} from './platform';

const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Electron/43.0.0 Safari/537.36';
const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Electron/43.0.0 Safari/537.36';
const LINUX_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function stubUserAgent(userAgent: string): void {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent },
  });
}

afterEach(() => {
  if (originalNavigatorDescriptor) {
    Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor);
  } else {
    delete (globalThis as Record<string, unknown>).navigator;
  }
});

describe('renderer shared platform detection', () => {
  it('detects macOS and Windows user agents', () => {
    expect(isMacUserAgent(MAC_UA)).toBe(true);
    expect(isMacUserAgent(WINDOWS_UA)).toBe(false);
    expect(isMacUserAgent(LINUX_UA)).toBe(false);

    expect(isWindowsUserAgent(WINDOWS_UA)).toBe(true);
    expect(isWindowsUserAgent(MAC_UA)).toBe(false);
    expect(isWindowsUserAgent(LINUX_UA)).toBe(false);
  });

  it('resolves file manager platform consistently with Windows vs macOS', () => {
    expect(resolveFileManagerPlatform(WINDOWS_UA)).toBe('windows');
    expect(resolveFileManagerPlatform(MAC_UA)).toBe('mac');
    expect(resolveFileManagerPlatform(LINUX_UA)).toBe('mac');
    expect(resolveFileManagerPlatform('')).toBe('mac');
  });

  it('reads current navigator.userAgent safely', () => {
    stubUserAgent(MAC_UA);
    expect(isMacPlatform()).toBe(true);
    expect(isWindowsPlatform()).toBe(false);
    expect(resolveFileManagerPlatform()).toBe('mac');

    stubUserAgent(WINDOWS_UA);
    expect(isMacPlatform()).toBe(false);
    expect(isWindowsPlatform()).toBe(true);
    expect(resolveFileManagerPlatform()).toBe('windows');
  });
});
