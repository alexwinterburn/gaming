-- AlterTable
ALTER TABLE "challenge_entries" ADD COLUMN     "expectedMarginBps" INTEGER,
ADD COLUMN     "modelledWinProbability" DOUBLE PRECISION;
