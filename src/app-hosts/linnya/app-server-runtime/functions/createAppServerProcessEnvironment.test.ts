import { describe, expect, it } from 'vitest';

import { createAppServerProcessEnvironment } from './createAppServerProcessEnvironment';

describe('createAppServerProcessEnvironment', () => {
  it('Windows 只复制声明过的环境并排除宿主分配器与 Electron/Node 启动注入', () => {
    expect(createAppServerProcessEnvironment({
      NODE_ENV: 'development',
      PATH: '/usr/bin',
      LINNYA_PLUGIN_ROOT: '/plugins',
      LINNYA_PLUGIN_BACKEND_DIRECT_DIRS: '/workspace/private-plugin',
      LINNYA_CLI_CONNECTION_FILE: '/tmp/linnya-runtime.json',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: '--require=/tmp/inject.js',
      MallocLargeCache: '1',
      MallocSpaceEfficient: '1',
      UNRELATED_SECRET: 'secret',
    }, 'win32')).toEqual({
      NODE_ENV: 'development',
      PATH: '/usr/bin',
      LINNYA_PLUGIN_ROOT: '/plugins',
      LINNYA_PLUGIN_BACKEND_DIRECT_DIRS: '/workspace/private-plugin',
      LINNYA_CLI_CONNECTION_FILE: '/tmp/linnya-runtime.json',
    });
  });
});
