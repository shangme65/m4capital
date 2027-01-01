import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const MEMPOOL_HASHRATE_URL =
  "https://mempool.space/api/v1/mining/hashrate/3d";
const BLOCKCHAIN_INFO_BTC_PRICE_URL = "https://blockchain.info/ticker";
const COINGECKO_BTC_PRICE_URL =
  "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd";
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

async function fetchJson(url: string, timeoutMs = 6_000): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Request failed (${response.status})`);
    }
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchBtcUsd(): Promise<number> {
  const sources = [
    {
      name: "Blockchain.info",
      load: async () => {
        const data = (await fetchJson(
          BLOCKCHAIN_INFO_BTC_PRICE_URL,
        )) as { USD?: { last?: number } };
        return Number(data.USD?.last);
      },
    },
    {
      name: "CoinGecko",
      load: async () => {
        const data = (await fetchJson(COINGECKO_BTC_PRICE_URL)) as {
          bitcoin?: { usd?: number };
        };
        return Number(data.bitcoin?.usd);
      },
    },
    {
      name: "Binance",
      load: async () => {
        const data = (await fetchJson(BINANCE_BTC_PRICE_URL)) as {
          price?: string;
        };
        return Number(data.price);
      },
    },
  ];

  try {
    return await Promise.any(
      sources.map(async (source) => {
        const price = await source.load();
        if (!Number.isFinite(price) || price <= 0) {
          throw new Error(`${source.name}: invalid price`);
        }
        return price;
      }),
    );
  } catch (error) {
    const details =
      error instanceof AggregateError
        ? error.errors
            .map((sourceError: unknown) =>
              sourceError instanceof Error
                ? sourceError.message
                : "source failed",
            )
            .join("; ")
        : error instanceof Error
          ? error.message
          : "all sources failed";
    throw new Error(`No BTC/USD source available (${details})`);
  }
}

export async function GET() {
  try {
    const [hashRateData, btcUsd] = await Promise.all([
      fetchJson(MEMPOOL_HASHRATE_URL) as Promise<MempoolHashrateResponse>,
      fetchBtcUsd(),
    ]);

    const networkHashrateHps =
      hashRateData.currentHashrate ??
      hashRateData.hashrates?.at(-1)?.avgHashrate;
    const difficulty =
      hashRateData.currentDifficulty ??
      hashRateData.difficulty?.at(-1)?.difficulty;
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
