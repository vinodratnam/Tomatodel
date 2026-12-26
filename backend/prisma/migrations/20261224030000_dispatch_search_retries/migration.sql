-- AlterTable: add persistent dispatch_search_retries counter (independent of dispatch_attempts)
ALTER TABLE "orders"
ADD COLUMN "dispatch_search_retries" INTEGER NOT NULL DEFAULT 0;

-- CheckConstraint: never allow negative search retry counts
ALTER TABLE "orders"
ADD CONSTRAINT "orders_dispatch_search_retries_non_negative"
CHECK ("dispatch_search_retries" >= 0);
