const mockCloseDispatch = jest.fn().mockResolvedValue(undefined);
const mockStartDispatchWorkers = jest.fn(() => ({ close: mockCloseDispatch }));
const mockEnsureLocationConsumerGroup = jest.fn().mockResolvedValue(undefined);
const mockReconcileActiveOrderSets = jest.fn().mockResolvedValue({ riders: 0, orders: 0 });
const mockFlushOutbox = jest.fn().mockResolvedValue({ claimed: 0, processed: 0, retried: 0, failed: 0 });
const mockFlushLocationHistory = jest.fn().mockResolvedValue({ claimed: 0, inserted: 0, acked: 0 });
const mockSweepExpiredOffers = jest.fn().mockResolvedValue(0);

jest.mock('../../src/modules/dispatch/dispatch.worker', () => ({
  startDispatchWorkers: mockStartDispatchWorkers,
}));
jest.mock('../../src/modules/dispatch/dispatch.service', () => ({
  sweepExpiredOffers: mockSweepExpiredOffers,
}));
jest.mock('../../src/modules/riders/riders.service', () => ({
  ensureLocationConsumerGroup: mockEnsureLocationConsumerGroup,
  flushRiderLocationHistoryBatch: mockFlushLocationHistory,
}));
jest.mock('../../src/modules/tracking/tracking.service', () => ({
  reconcileActiveOrderSets: mockReconcileActiveOrderSets,
}));
jest.mock('../../src/infra/outbox', () => ({
  flushPendingOutboxEvents: mockFlushOutbox,
}));

import { envSchema } from '../../src/config/env';
import { startWorkerRuntime } from '../../src/worker';

describe('Worker Runtime (Combined / Standalone Reuse)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5433/db';
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.JWT_SECRET = 'x'.repeat(32);
    process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_test';
  });

  it('defaults RUN_WORKER_IN_API to false and accepts true', () => {
    const base = {
      DATABASE_URL: 'postgresql://user:pass@localhost:5433/db',
      REDIS_URL: 'redis://localhost:6379',
      JWT_SECRET: 'x'.repeat(32),
      PAYMENT_WEBHOOK_SECRET: 'whsec_test',
    };
    const defaultParsed = envSchema.parse(base);
    expect(defaultParsed.RUN_WORKER_IN_API).toBe(false);

    const enabledParsed = envSchema.parse({ ...base, RUN_WORKER_IN_API: 'true' });
    expect(enabledParsed.RUN_WORKER_IN_API).toBe(true);
  });

  it('starts once, prevents duplicate initialization, and closes cleanly', async () => {
    const runtime = await startWorkerRuntime();

    expect(mockEnsureLocationConsumerGroup).toHaveBeenCalledTimes(1);
    expect(mockReconcileActiveOrderSets).toHaveBeenCalledTimes(1);
    expect(mockStartDispatchWorkers).toHaveBeenCalledTimes(1);

    // Duplicate start in the same process must be rejected
    await expect(startWorkerRuntime()).rejects.toThrow(/already started/i);
    expect(mockStartDispatchWorkers).toHaveBeenCalledTimes(1);

    // Close is idempotent and releases dispatch workers
    await runtime.close();
    await runtime.close();
    expect(mockCloseDispatch).toHaveBeenCalledTimes(1);

    // After closing, runtime can be started again cleanly
    const restarted = await startWorkerRuntime();
    expect(mockStartDispatchWorkers).toHaveBeenCalledTimes(2);
    await restarted.close();
    expect(mockCloseDispatch).toHaveBeenCalledTimes(2);
  });
});
