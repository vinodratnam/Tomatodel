-- AlterTable: add unique sample_id for idempotent Redis Stream batch persistence
ALTER TABLE "rider_location_history"
ADD COLUMN "sample_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "rider_location_history_sample_id_key"
ON "rider_location_history"("sample_id");
