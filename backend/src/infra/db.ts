import { PrismaClient } from '@prisma/client';
import { logger } from './logger';

/**
 * Canonical row lock ordering for ALL multi-row PostgreSQL transactions
 * to guarantee deadlock freedom across concurrent API and worker processes:
 *
 *   1. orders            (WHERE id = $orderId FOR UPDATE)
 *   2. dispatch_offers   (ORDER BY id ASC FOR UPDATE)
 *   3. order_assignments (WHERE order_id = $orderId AND active = true FOR UPDATE)
 *   4. riders            (ORDER BY id ASC FOR UPDATE)
 *
 * Atomic capacity transfer invariant on pending offer acceptance:
 *   - reserved_count = reserved_count - 1
 *   - active_assignments_count = active_assignments_count + 1
 *   Executed inside the same transaction that transitions dispatch_offers.status
 *   from PENDING -> ACCEPTED (with expires_at > NOW()) and inserts order_assignments.
 */
export const CANONICAL_LOCK_ORDER = [
  'orders',
  'dispatch_offers',
  'order_assignments',
  'riders',
] as const;

let prismaClient: PrismaClient | null = null;

export function getPrisma(): PrismaClient {
  if (!prismaClient) {
    prismaClient = new PrismaClient({
      log:
        process.env.NODE_ENV === 'development'
          ? [{ emit: 'event', level: 'error' }, { emit: 'event', level: 'warn' }]
          : [{ emit: 'event', level: 'error' }],
    });

    prismaClient.$on('error' as never, (event: unknown) => {
      logger.error({ event }, 'Prisma database error');
    });
  }
  return prismaClient;
}

export async function checkDatabaseConnection(): Promise<boolean> {
  const prisma = getPrisma();
  await prisma.$queryRaw`SELECT 1`;
  return true;
}

export async function disconnectDatabase(): Promise<void> {
  if (prismaClient) {
    await prismaClient.$disconnect();
    prismaClient = null;
  }
}
