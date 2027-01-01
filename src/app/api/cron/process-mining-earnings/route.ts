import { NextRequest, NextResponse } from "next/server";
import {
  createErrorResponse,
  createSuccessResponse,
} from "@/lib/middleware/errorHandler";
import { prisma } from "@/lib/prisma";
import { generateId } from "@/lib/generate-id";

export const dynamic = "force-dynamic";

// Daily BTC profit per plan (mirrors MINING_PLANS in purchase/route.ts)
const DAILY_PROFIT_BTC: Record<string, number> = {
  Starter: 0.03856,
  Basic: 0.04241,
  Standard: 0.04665,
  Professional: 0.05132,
  Advanced: 0.05645,
  Enterprise: 0.07903,
};

/**
 * GET /api/cron/process-mining-earnings
 *
 * Runs hourly. For every ACTIVE mining contract it:
 *  1. Credits only after a full 24-hour earning window has elapsed.
 *  2. Creates a MiningEarning record.
 *  3. Increments totalEarned on the contract.
 *  4. Sends a notification to the user.
 *  5. Expires contracts whose endDate has passed.
 *
 * Secure with CRON_SECRET bearer token.
 */
export async function GET(request: NextRequest) {
  // ── Auth ────────────────────────────────────────────────────────────────
  // Vercel Cron and GitHub Actions both send CRON_SECRET as a bearer token.
  // The x-vercel-cron header proves nothing: anyone can send it.

  const expectedSecret = process.env.CRON_SECRET;

  if (!expectedSecret) {
    console.error("❌ [Mining Cron] CRON_SECRET not configured");
    return createErrorResponse(
      "Configuration error",
      "CRON_SECRET not configured",
      undefined,
      500,
    );
  }

  if (request.headers.get("authorization") !== `Bearer ${expectedSecret}`) {
    console.error("❌ [Mining Cron] Invalid cron secret");
    return createErrorResponse(
      "Unauthorized",
      "Invalid cron secret",
      undefined,
      401,
    );
  }

  console.log("⛏️  [Mining Cron] Starting daily earnings processing...");

  const now = new Date();

  // ── 1. Expire contracts whose endDate has passed ─────────────────────────

  const expired = await prisma.miningContract.updateMany({
    where: {
      status: "ACTIVE",
      endDate: { lt: now },
    },
    data: { status: "EXPIRED" },
  });

  if (expired.count > 0) {
    console.log(`📛 [Mining Cron] Expired ${expired.count} contracts`);
  }

  // ── 2. Find all currently ACTIVE contracts ───────────────────────────────

  const activeContracts = await prisma.miningContract.findMany({
    where: { status: "ACTIVE" },
    include: { User: { select: { id: true, email: true } } },
  });

  console.log(
    `📋 [Mining Cron] Processing ${activeContracts.length} active contracts`,
  );

  let credited = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const contract of activeContracts) {
    try {
      // ── 24-hour accrual: credit only after one full earning window ─────
      const latestEarning = await prisma.miningEarning.findFirst({
        where: {
          contractId: contract.id,
        },
        orderBy: { date: "desc" },
      });

      const lastCreditAt = latestEarning?.date ?? contract.startDate;
      const nextCreditAt = new Date(
        lastCreditAt.getTime() + 24 * 60 * 60 * 1000,
      );

      if (now < nextCreditAt) {
        skipped++;
        continue;
      }

      // ── Resolve daily profit amount ──────────────────────────────────────
      const dailyBtc = DAILY_PROFIT_BTC[contract.planName];
      if (!dailyBtc) {
        // Unknown plan name – try to parse from contract.hashrate field
        console.warn(
          `⚠️  [Mining Cron] Unknown plan "${contract.planName}" for contract ${contract.id}, skipping`,
        );
        errors.push(`Unknown plan: ${contract.planName} (${contract.id})`);
        continue;
      }

      let approxUsd: number | null = null;
      try {
        const btcPriceResponse = await fetch(
          "https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT",
        );
        if (btcPriceResponse.ok) {
          const btcPrice = await btcPriceResponse.json();
          const btcUsd = Number(btcPrice.price);
          if (Number.isFinite(btcUsd) && btcUsd > 0) {
            approxUsd = dailyBtc * btcUsd;
          }
        }
      } catch (error) {
        console.warn(
          "[Mining Cron] BTC price lookup failed; storing BTC earnings without USD value",
          error,
        );
      }

      // ── Create earning + update totalEarned atomically ───────────────────
      await prisma.$transaction([
        prisma.miningEarning.create({
          data: {
            id: generateId(),
            userId: contract.userId,
            contractId: contract.id,
            amount: dailyBtc,
            currency: "BTC",
            amountUsd: approxUsd,
            hashrateAvg: contract.hashrateValue,
            date: now,
            status: "PAID",
          },
        }),
        prisma.miningContract.update({
          where: { id: contract.id },
          data: { totalEarned: { increment: dailyBtc } },
        }),
      ]);

      // ── Notification ─────────────────────────────────────────────────────
      await prisma.notification.create({
        data: {
          id: generateId(),
          userId: contract.userId,
          type: "SUCCESS",
          title: "Mining Earnings Credited",
          message: `You earned ${dailyBtc.toFixed(5)} BTC${approxUsd ? ` (~$${approxUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })})` : ""} from your ${contract.planName} mining contract.`,
          amount: approxUsd ?? dailyBtc,
          asset: approxUsd ? "USD" : "BTC",
        },
      });

      credited++;
      console.log(
        `✅ [Mining Cron] Credited ${dailyBtc} BTC to user ${contract.userId} (contract ${contract.id})`,
      );
    } catch (err: any) {
      console.error(
        `❌ [Mining Cron] Error processing contract ${contract.id}:`,
        err,
      );
      errors.push(`${contract.id}: ${err?.message ?? "unknown error"}`);
    }
  }

  console.log(
    `⛏️  [Mining Cron] Done — credited: ${credited}, skipped (already run): ${skipped}, errors: ${errors.length}, expired: ${expired.count}`,
  );

  return createSuccessResponse({
    credited,
    skipped,
    expired: expired.count,
    errors,
    processedAt: now.toISOString(),
  });
}
