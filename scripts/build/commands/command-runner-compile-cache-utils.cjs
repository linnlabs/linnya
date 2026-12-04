const fs = require('node:fs');
const path = require('node:path');

/**
 * 递归恢复目录树写权限（自顶向下先放开目录，再放开文件），供重新构建或清理
 * `dist/main/commands/compile-cache` / `dist_build` 时避免 POSIX 0555/0444 导致 EACCES。
 */
function unlockDirectoryTreeWritable(rootDirectory) {
  if (!fs.existsSync(rootDirectory)) return;
  let rootStat;
  try {
    rootStat = fs.lstatSync(rootDirectory);
  } catch (error) {
    if (error && error.code === 'ENOENT') return;
    throw error;
  }
  if (rootStat.isSymbolicLink()) return;
  if (!rootStat.isDirectory()) {
    fs.chmodSync(rootDirectory, process.platform === 'win32' ? 0o666 : 0o644);
    return;
  }
  if (process.platform !== 'win32') {
    fs.chmodSync(rootDirectory, 0o755);
  }
  for (const entry of fs.readdirSync(rootDirectory, { withFileTypes: true })) {
    const entryPath = path.join(rootDirectory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      unlockDirectoryTreeWritable(entryPath);
    } else if (entry.isFile()) {
      fs.chmodSync(entryPath, process.platform === 'win32' ? 0o666 : 0o644);
    }
  }
}

/**
 * 递归将编译缓存目录树锁定为只读（自底向上先锁文件 0444，再锁目录 0555），
 * 确保运行时 Node 进程既可读取预生成字节码缓存，又绝不能向应用包内写回新文件。
 */
function lockDirectoryTreeReadOnly(rootDirectory) {
  const rootStat = fs.lstatSync(rootDirectory);
  if (rootStat.isSymbolicLink()) {
    throw new Error(`Command runner compile cache path must not be a symlink: ${rootDirectory}`);
  }
  if (!rootStat.isDirectory()) {
    throw new Error(`Command runner compile cache path must be a directory: ${rootDirectory}`);
  }
  for (const entry of fs.readdirSync(rootDirectory, { withFileTypes: true })) {
    const entryPath = path.join(rootDirectory, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Command runner compile cache must not contain symlinks: ${entryPath}`);
    }
    if (entry.isDirectory()) {
      lockDirectoryTreeReadOnly(entryPath);
    } else if (entry.isFile()) {
      fs.chmodSync(entryPath, 0o444);
    }
  }
  if (process.platform !== 'win32') {
    fs.chmodSync(rootDirectory, 0o555);
  }
}

/**
 * 校验 POSIX 平台下目录树中全部目录与常规文件均已去除写权限位（mode & 0o222 === 0）。
 */
function assertDirectoryTreeReadOnly(rootDirectory) {
  const rootStat = fs.lstatSync(rootDirectory);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(`Expected read-only compile cache directory: ${rootDirectory}`);
  }
  if (process.platform !== 'win32' && (rootStat.mode & 0o222) !== 0) {
    throw new Error(`Compile cache directory is still writable: ${rootDirectory}`);
  }
  for (const entry of fs.readdirSync(rootDirectory, { withFileTypes: true })) {
    const entryPath = path.join(rootDirectory, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Compile cache must not contain symlinks: ${entryPath}`);
    }
    if (entry.isDirectory()) {
      assertDirectoryTreeReadOnly(entryPath);
    } else if (entry.isFile()) {
      const fileStat = fs.statSync(entryPath);
      if (process.platform !== 'win32' && (fileStat.mode & 0o222) !== 0) {
        throw new Error(`Compile cache file is still writable: ${entryPath}`);
      }
    }
  }
}

module.exports = {
  assertDirectoryTreeReadOnly,
  lockDirectoryTreeReadOnly,
  unlockDirectoryTreeWritable,
};
