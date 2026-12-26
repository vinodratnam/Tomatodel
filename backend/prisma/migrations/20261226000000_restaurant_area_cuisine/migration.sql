-- AlterTable
ALTER TABLE "restaurants"
ADD COLUMN "area" TEXT,
ADD COLUMN "cuisine" TEXT;

-- CreateIndex
CREATE INDEX "restaurants_area_idx" ON "restaurants"("area");

-- CreateIndex
CREATE INDEX "restaurants_cuisine_idx" ON "restaurants"("cuisine");
