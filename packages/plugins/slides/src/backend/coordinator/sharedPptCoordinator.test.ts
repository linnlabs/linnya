import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';

import {
  activateSharedPptCoordinatorRuntime,
  deactivateSharedPptCoordinatorRuntime,
  getSharedPptCoordinator,
} from './sharedPptCoordinator';

const coordinatorFactoryMock = vi.hoisted(() => ({
  createPptCoordinator: vi.fn(),
}));

const buildExecutionMock = vi.hoisted(() => ({
  executor: { typecheckCodegenSource: vi.fn() },
  activate: vi.fn(),
  deactivate: vi.fn(async () => {}),
}));

vi.mock('./createPptCoordinator', () => ({
  createPptCoordinator: coordinatorFactoryMock.createPptCoordinator,
}));

vi.mock('../features/presentationBuildExecution/orchestration/sharedPresentationBuildExecution', () => ({
  activateSharedPresentationBuildExecution: buildExecutionMock.activate,
  deactivateSharedPresentationBuildExecution: buildExecutionMock.deactivate,
  getSharedPresentationBuildExecution: () => buildExecutionMock.executor,
}));

const databases: Database.Database[] = [];
function createDb(): Database.Database {
  const db = new Database(':memory:');
  databases.push(db);
  return db;
}

describe('getSharedPptCoordinator', () => {
  afterEach(() => {
    for (const db of databases.splice(0)) db.close();
  });

  beforeEach(async () => {
    vi.resetAllMocks();
    await deactivateSharedPptCoordinatorRuntime();
  });

  it('同一个 Database 对象只创建一个 Slides coordinator', () => {
    const db = createDb();
    const coordinator = { getCodegenPresentationService: vi.fn() };
    coordinatorFactoryMock.createPptCoordinator.mockReturnValue(coordinator);
    activateSharedPptCoordinatorRuntime();

    expect(getSharedPptCoordinator(db)).toBe(coordinator);
    expect(getSharedPptCoordinator(db)).toBe(coordinator);
    expect(coordinatorFactoryMock.createPptCoordinator).toHaveBeenCalledTimes(1);
    expect(coordinatorFactoryMock.createPptCoordinator).toHaveBeenCalledWith(db, {
      buildExecution: buildExecutionMock.executor,
    });
  });

  it('coordinator 已被其他入口创建后仍可绑定 conversation resolver', () => {
    const db = createDb();
    const coordinator = { bindConversationFilePathResolver: vi.fn() };
    const resolver = { resolveRelativePath: vi.fn() };
    coordinatorFactoryMock.createPptCoordinator.mockReturnValue(coordinator);
    activateSharedPptCoordinatorRuntime();

    expect(getSharedPptCoordinator(db)).toBe(coordinator);
    expect(getSharedPptCoordinator(db, { conversationFilePathResolver: resolver })).toBe(coordinator);
    expect(coordinator.bindConversationFilePathResolver).toHaveBeenCalledWith(resolver);
    expect(coordinatorFactoryMock.createPptCoordinator).toHaveBeenCalledTimes(1);
  });

  it('不同 Database 对象不会共享 coordinator 状态', () => {
    const firstDb = createDb();
    const secondDb = createDb();
    const firstCoordinator = { id: 'first' };
    const secondCoordinator = { id: 'second' };
    coordinatorFactoryMock.createPptCoordinator
      .mockReturnValueOnce(firstCoordinator)
      .mockReturnValueOnce(secondCoordinator);
    activateSharedPptCoordinatorRuntime();

    expect(getSharedPptCoordinator(firstDb)).toBe(firstCoordinator);
    expect(getSharedPptCoordinator(secondDb)).toBe(secondCoordinator);
    expect(coordinatorFactoryMock.createPptCoordinator).toHaveBeenCalledTimes(2);
  });

  it('runtime 未启用时拒绝创建共享 coordinator', () => {
    const db = createDb();

    expect(() => getSharedPptCoordinator(db)).toThrow('Slides coordinator runtime is not active.');
    expect(coordinatorFactoryMock.createPptCoordinator).not.toHaveBeenCalled();
  });

  it('runtime 停用时卸载已缓存的 coordinator', async () => {
    const db = createDb();
    const firstCoordinator = { id: 'first' };
    const secondCoordinator = { id: 'second' };
    coordinatorFactoryMock.createPptCoordinator
      .mockReturnValueOnce(firstCoordinator)
      .mockReturnValueOnce(secondCoordinator);

    activateSharedPptCoordinatorRuntime();
    expect(getSharedPptCoordinator(db)).toBe(firstCoordinator);

    await deactivateSharedPptCoordinatorRuntime();
    activateSharedPptCoordinatorRuntime();
    expect(getSharedPptCoordinator(db)).toBe(secondCoordinator);
    expect(coordinatorFactoryMock.createPptCoordinator).toHaveBeenCalledTimes(2);
  });
});
