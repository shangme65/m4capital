import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const MEMPOOL_HASHRATE_URL =
  "https://mempool.space/api/v1/mining/hashrate/3d";
const BINANCE_BTC_PRICE_URL =
  "https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT";
const CURRENT_BLOCK_REWARD_BTC = 3.125;
const BLOCKS_PER_DAY = 144;

interface MempoolHashrateResponse {
  currentHashrate?: number;
  currentDifficulty?: number;
  hashrates?: Array<{ avgHashrate?: number }>;
  difficulty?: Array<{ difficulty?: number }>;
}

export async function GET() {
  try {
    const [hashrateResponse, btcPriceResponse] = await Promise.all([
      fetch(MEMPOOL_HASHRATE_URL, { cache: "no-store" }),
      fetch(BINANCE_BTC_PRICE_URL, { cache: "no-store" }),
    ]);

    if (!hashrateResponse.ok) {
      throw new Error(
        `Bitcoin network stats request failed (${hashrateResponse.status})`,
      );
    }
    if (!btcPriceResponse.ok) {
      throw new Error(
        `BTC price request failed (${btcPriceResponse.status})`,
      );
    }

    const hashRateData =
      (await hashrateResponse.json()) as MempoolHashrateResponse;
    const btcPriceData = (await btcPriceResponse.json()) as {
      price?: string;
    };

    const networkHashrateHps =
      hashRateData.currentHashrate ??
      hashRateData.hashrates?.at(-1)?.avgHashrate;
    const difficulty =
      hashRateData.currentDifficulty ??
      hashRateData.difficulty?.at(-1)?.difficulty;
    const btcUsd = Number(btcPriceData.price);

    if (
      !Number.isFinite(networkHashrateHps) ||
      (networkHashrateHps ?? 0) <= 0 ||
      !Number.isFinite(difficulty) ||
      (difficulty ?? 0) <= 0 ||
      !Number.isFinite(btcUsd) ||
      btcUsd <= 0
    ) {
      throw new Error("Bitcoin network stats response contained invalid data");
    }

    return NextResponse.json({
      btcUsd,
      networkHashrateHps,
      difficulty,
      blockReward: CURRENT_BLOCK_REWARD_BTC,
      blocksPerDay: BLOCKS_PER_DAY,
    });
  } catch (error) {
    console.error("[Mining Network Stats] Failed to load live stats:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load live Bitcoin network stats",
      },
      { status: 502 },
    );
  }
}
