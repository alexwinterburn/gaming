-- AlterTable
ALTER TABLE "challenges" ADD COLUMN     "houseMarginBps" INTEGER,
ADD COLUMN     "targetWinProbability" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "games" ADD COLUMN     "houseConfig" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "statPriors" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "statPriorsAt" TIMESTAMP(3);
