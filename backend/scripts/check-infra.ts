import dotenv from 'dotenv';
import path from 'path';
import Redis from 'ioredis';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;

  if (!databaseUrl || !redisUrl) {
    throw new Error('DATABASE_URL and REDIS_URL must be set (copy .env.example to .env)');
  }

  const prisma = new PrismaClient();
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 5000 });

  let ok = true;

  try {
    const dbResult = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`;
    console.log('PostgreSQL connectivity: OK', dbResult);
  } catch (err) {
    ok = false;
    console.error('PostgreSQL connectivity: FAILED', (err as Error).message);
  } finally {
    await prisma.$disconnect();
  }

  try {
    const pong = await redis.ping();
    console.log('Redis connectivity: OK', { ping: pong });
  } catch (err) {
    ok = false;
    console.error('Redis connectivity: FAILED', (err as Error).message);
  } finally {
    redis.disconnect();
  }

  if (!ok) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
