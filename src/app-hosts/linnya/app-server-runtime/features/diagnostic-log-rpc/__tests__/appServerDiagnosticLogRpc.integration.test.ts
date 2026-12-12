import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { setImmediate as nextTurn } from 'node:timers/promises';

import { describe, expect, it, vi } from 'vitest';

import {
  createDiagnosticLogEnvelope,
  DEFAULT_DIAGNOSTIC_LOG_PROJECTION_LIMITS,
  projectDiagnosticLogEntry,
} from '../../../../../../shared/logging';
import { createAppServerRpcPeer } from '../../../../app-server-rpc';
import { createAppServerDiagnosticLogForwarder } from '../orchestration/createAppServerDiagnosticLogForwarder';
import { createDesktopDiagnosticLogRpcHandlers } from '../orchestration/createDesktopDiagnosticLogRpcHandlers';

function diagnosticRecord(message: string) {
  return projectDiagnosticLogEntry({
    receivedAt: new Date('2026-08-28T12:00:00.000Z'),
    level: 'INFO',
    module: 'App-Server-Backend',
    message,
  }, DEFAULT_DIAGNOSTIC_LOG_PROJECTION_LIMITS);
}

function createBackendAwaitingLogReceipt() {
  const input = new PassThrough();
  const output = new PassThrough();
  const backend = createAppServerRpcPeer({ input, output, handlers: new Map() });
  const onFailure = vi.fn();
  const logs = createAppServerDiagnosticLogForwarder(backend, onFailure);
  return {
    input, output, backend, onFailure, logs,
    dispose() {
      backend.dispose();
      input.destroy();
      output.destroy();
    },
  };
}

describe('App Server diagnostic log RPC', () => {
  it('把 Backend 已投影记录交给 Desktop 唯一 writer', async () => {
    const desktopToBackend = new PassThrough();
    const backendToDesktop = new PassThrough();
    const written: string[] = [];
    const desktop = createAppServerRpcPeer({
      input: backendToDesktop,
      output: desktopToBackend,
      handlers: createDesktopDiagnosticLogRpcHandlers({
        writeRecord: record => written.push(record.line),
      }),
    });
    const backend = createAppServerRpcPeer({
      input: desktopToBackend,
      output: backendToDesktop,
      handlers: new Map(),
    });
    const { forward } = createAppServerDiagnosticLogForwarder(backend);
    const record = diagnosticRecord('ready');

    forward(createDiagnosticLogEnvelope(record));
    await expect.poll(() => written).toEqual([record.line]);

    desktop.dispose();
    backend.dispose();
    desktopToBackend.destroy();
    backendToDesktop.destroy();
  });

  it('正常关停取消在途回执与后续转发时不报告失败', async () => {
    const fixture = createBackendAwaitingLogReceipt();
    try {
      const sent = once(fixture.output, 'data');
      fixture.logs.forward(createDiagnosticLogEnvelope(diagnosticRecord('backend stopped')));
      await sent;

      const shutdownReason = new Error('App Server Backend owner 正在关闭');
      fixture.logs.stopForShutdown(shutdownReason);
      fixture.backend.dispose(shutdownReason);
      fixture.logs.forward(createDiagnosticLogEnvelope(diagnosticRecord('after shutdown')));
      await nextTurn();

      expect(fixture.onFailure).not.toHaveBeenCalled();
    } finally {
      fixture.dispose();
    }
  });

  it('关停期间的真实 RPC 断开仍报告原始错误', async () => {
    const fixture = createBackendAwaitingLogReceipt();
    try {
      const sent = once(fixture.output, 'data');
      fixture.logs.forward(createDiagnosticLogEnvelope(diagnosticRecord('in flight')));
      await sent;

      const failure = new Error('Desktop diagnostic pipe disconnected');
      const settlement = expect(fixture.backend.completed).rejects.toBe(failure);
      fixture.input.destroy(failure);
      fixture.logs.stopForShutdown(new Error('App Server Backend owner 正在关闭'));
      await settlement;

      expect(fixture.onFailure).toHaveBeenCalledExactlyOnceWith(failure);
    } finally {
      fixture.dispose();
    }
  });
});
