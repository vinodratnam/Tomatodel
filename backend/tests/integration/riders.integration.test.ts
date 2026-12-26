import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import {
  disconnectRedis,
  findFreshNearbyRiders,
  getFreshRiderState,
  getRedis,
  recordRiderLocationInRedis,
  REDIS_KEYS,
} from '../../src/infra/redis';
import {
  flushRiderLocationHistoryBatch,
  getRiderAvailability,
} from '../../src/modules/riders/riders.service';

process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_HOOK = 'true';

describe('Riders & Location Ingestion (PostgreSQL + Redis Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();
  const redis = getRedis();

  let rider1Id: string;
  let rider1Token: string;
  let rider2Id: string;
  let rider2Token: string;
  const userIdsToCleanup: string[] = [];

  beforeAll(async () => {
    const evalRes = await request(app).post('/api/eval/actors').send({
      riders: 2,
      restaurants: 0,
      customers: 0,
      near: { lat: 17.385, lng: 78.486 },
      rider_capacity: 2,
    });
    expect(evalRes.status).toBe(201);

    rider1Id = evalRes.body.riders[0].id;
    rider1Token = evalRes.body.riders[0].token;
    rider2Id = evalRes.body.riders[1].id;
    rider2Token = evalRes.body.riders[1].token;

    const riders = await prisma.rider.findMany({
      where: { id: { in: [rider1Id, rider2Id] } },
      select: { userId: true },
    });
    userIdsToCleanup.push(...riders.map((r) => r.userId));
  });

  beforeEach(async () => {
    // Clean rider state, GEO members, and location history stream before each test.
    await redis.del(
      REDIS_KEYS.ridersGeo,
      REDIS_KEYS.riderState(rider1Id),
      REDIS_KEYS.riderState(rider2Id),
      REDIS_KEYS.riderLocationBuffer
    );
    await prisma.riderLocationHistory.deleteMany({
      where: { riderId: { in: [rider1Id, rider2Id] } },
    });
  });

  afterAll(async () => {
    try {
      await redis.del(
        REDIS_KEYS.ridersGeo,
        REDIS_KEYS.riderState(rider1Id),
        REDIS_KEYS.riderState(rider2Id),
        REDIS_KEYS.riderLocationBuffer
      );
      await prisma.riderLocationHistory.deleteMany({
        where: { riderId: { in: [rider1Id, rider2Id] } },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIdsToCleanup } } });
    } finally {
      await Promise.allSettled([disconnectRedis(), disconnectDatabase()]);
    }
  });

  it('stores latest location atomically in Redis GEO, state hash (60s TTL), and history stream', async () => {
    const res = await request(app)
      .post(`/api/riders/${rider1Id}/location`)
      .set('Authorization', `Bearer ${rider1Token}`)
      .send({ lat: 17.385, lng: 78.486, heading: 90, speed: 25 });

    expect(res.status).toBe(200);
    expect(res.body.riderId).toBe(rider1Id);
    expect(res.body.online).toBe(true);
    expect(res.body.heading).toBe(90);
    expect(res.body.speed).toBe(25);

    const ttl = await redis.ttl(REDIS_KEYS.riderState(rider1Id));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);

    const nearby = await findFreshNearbyRiders(17.385, 78.486, 5);
    expect(nearby.map((r) => r.riderId)).toContain(rider1Id);

    // No PostgreSQL write on individual ping.
    const dbCountBeforeFlush = await prisma.riderLocationHistory.count({
      where: { riderId: rider1Id },
    });
    expect(dbCountBeforeFlush).toBe(0);

    // History stream has exactly 1 buffered entry.
    const streamLen = await redis.xlen(REDIS_KEYS.riderLocationBuffer);
    expect(streamLen).toBe(1);
  });

  it('treats missing/expired/stale riders as offline and prunes them from Redis GEO', async () => {
    // Missing state -> offline
    expect((await getRiderAvailability(rider1Id)).online).toBe(false);

    // Record rider1 fresh and rider2 with stale timestamp (>60s old) still present in GEO
    await request(app)
      .post(`/api/riders/${rider1Id}/location`)
      .set('Authorization', `Bearer ${rider1Token}`)
      .send({ lat: 17.385, lng: 78.486 });

    await request(app)
      .post(`/api/riders/${rider2Id}/location`)
      .set('Authorization', `Bearer ${rider2Token}`)
      .send({ lat: 17.386, lng: 78.487 });

    // Force rider2 timestamp older than 60s to simulate stale state even before TTL fires.
    await redis.hset(REDIS_KEYS.riderState(rider2Id), 'ts', String(Date.now() - 61_000));
    expect((await getRiderAvailability(rider2Id)).online).toBe(false);

    const nearby = await findFreshNearbyRiders(17.385, 78.486, 5);
    const nearbyIds = nearby.map((r) => r.riderId);
    expect(nearbyIds).toContain(rider1Id);
    expect(nearbyIds).not.toContain(rider2Id);

    // Verify stale rider2 was pruned from riders:geo.
    const rider2Pos = await redis.geopos(REDIS_KEYS.ridersGeo, rider2Id);
    expect(rider2Pos[0]).toBeNull();
  });

  it('batches multiple pings and flushes them into PostgreSQL RiderLocationHistory', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await request(app)
        .post(`/api/riders/${rider1Id}/location`)
        .set('Authorization', `Bearer ${rider1Token}`)
        .send({ lat: 17.385 + i * 0.001, lng: 78.486 + i * 0.001 });
      expect(res.status).toBe(200);
    }

    expect(await prisma.riderLocationHistory.count({ where: { riderId: rider1Id } })).toBe(0);

    const stats = await flushRiderLocationHistoryBatch({ consumerName: 'test-consumer-batch' });
    expect(stats.claimed).toBe(3);
    expect(stats.inserted).toBe(3);
    expect(stats.acknowledged).toBe(3);
    expect(stats.streamLength).toBe(0);
    expect(stats.pendingCount).toBe(0);

    const rows = await prisma.riderLocationHistory.findMany({ where: { riderId: rider1Id } });
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.sampleId !== null)).toBe(true);
  });

  it('retains entries in pending list when PostgreSQL fails and retries cleanly', async () => {
    await request(app)
      .post(`/api/riders/${rider1Id}/location`)
      .set('Authorization', `Bearer ${rider1Token}`)
      .send({ lat: 17.385, lng: 78.486 });

    const spy = jest
      .spyOn(prisma.riderLocationHistory, 'createMany')
      .mockRejectedValueOnce(new Error('Simulated PostgreSQL outage'));

    await expect(
      flushRiderLocationHistoryBatch({ consumerName: 'worker-fail', minIdleMs: 0 })
    ).rejects.toThrow('Simulated PostgreSQL outage');
    spy.mockRestore();

    // Entry must NOT be lost or acknowledged.
    expect(await redis.xlen(REDIS_KEYS.riderLocationBuffer)).toBe(1);

    // Retry reclaims the pending entry via XAUTOCLAIM, persists it, and clears the stream.
    const retryStats = await flushRiderLocationHistoryBatch({
      consumerName: 'worker-retry',
      minIdleMs: 0,
    });
    expect(retryStats.claimed).toBe(1);
    expect(retryStats.inserted).toBe(1);
    expect(retryStats.acknowledged).toBe(1);
    expect(retryStats.streamLength).toBe(0);
    expect(retryStats.pendingCount).toBe(0);
  });

  it('recovers from worker crash after DB commit before XACK with zero duplicate rows', async () => {
    await request(app)
      .post(`/api/riders/${rider1Id}/location`)
      .set('Authorization', `Bearer ${rider1Token}`)
      .send({ lat: 17.385, lng: 78.486 });
    await request(app)
      .post(`/api/riders/${rider1Id}/location`)
      .set('Authorization', `Bearer ${rider1Token}`)
      .send({ lat: 17.386, lng: 78.487 });

    // 1. Worker commits batch to PostgreSQL, then "crashes" before XACK.
    const crashStats = await flushRiderLocationHistoryBatch({
      consumerName: 'worker-crashed',
      simulateCrashBeforeAck: true,
    });
    expect(crashStats.inserted).toBe(2);
    expect(crashStats.acknowledged).toBe(0);
    expect(crashStats.pendingCount).toBe(2);
    expect(crashStats.streamLength).toBe(2);

    // 2. Restarted worker reclaims and reprocesses the exact same stream entries.
    const recoveryStats = await flushRiderLocationHistoryBatch({
      consumerName: 'worker-restarted',
      minIdleMs: 0,
    });
    expect(recoveryStats.claimed).toBe(2);
    expect(recoveryStats.inserted).toBe(0); // skipDuplicates via unique sample_id!
    expect(recoveryStats.acknowledged).toBe(2);
    expect(recoveryStats.streamLength).toBe(0);
    expect(recoveryStats.pendingCount).toBe(0);

    // 3. Exactly 2 rows exist in PostgreSQL (zero duplicates).
    const rows = await prisma.riderLocationHistory.findMany({ where: { riderId: rider1Id } });
    expect(rows).toHaveLength(2);
  });

  it('prevents out-of-order older pings from overwriting newer Redis GEO and state', async () => {
    const newerTs = Date.now();
    const olderTs = newerTs - 5_000;

    const first = await recordRiderLocationInRedis({
      riderId: rider1Id,
      lat: 17.40,
      lng: 78.50,
      timestampMs: newerTs,
      ttlSeconds: 60,
      heading: 180,
      speed: 30,
    });
    expect(first.appliedLatest).toBe(true);

    const second = await recordRiderLocationInRedis({
      riderId: rider1Id,
      lat: 17.35,
      lng: 78.45,
      timestampMs: olderTs,
      ttlSeconds: 60,
      heading: 45,
      speed: 10,
    });
    expect(second.appliedLatest).toBe(false);

    // Live state must remain at the newer coordinates and timestamp.
    const state = await getFreshRiderState(rider1Id, 60);
    expect(state).not.toBeNull();
    expect(state!.ts).toBe(newerTs);
    expect(state!.lat).toBeCloseTo(17.40, 4);
    expect(state!.lng).toBeCloseTo(78.50, 4);
    expect(state!.heading).toBe(180);
    expect(state!.speed).toBe(30);

    // History stream preserved both samples.
    expect(await redis.xlen(REDIS_KEYS.riderLocationBuffer)).toBe(2);
  });
});
