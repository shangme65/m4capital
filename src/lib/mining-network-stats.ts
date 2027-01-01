export interface BitcoinNetworkStats {
  btcUsd: number;
  networkHashrateHps: number;
  difficulty: number;
  blockReward: number;
  blocksPerDay: number;
}

export function calculateEstimatedMiningProfit(
  hashrateTHs: number,
  durationDays: number,
  networkStats: BitcoinNetworkStats,
): number {
  if (
    !Number.isFinite(hashrateTHs) ||
    hashrateTHs <= 0 ||
    !Number.isFinite(durationDays) ||
    durationDays <= 0 ||
    !Number.isFinite(networkStats.networkHashrateHps) ||
    networkStats.networkHashrateHps <= 0 ||
    !Number.isFinite(networkStats.blockReward) ||
    networkStats.blockReward <= 0 ||
    !Number.isFinite(networkStats.blocksPerDay) ||
    networkStats.blocksPerDay <= 0
  ) {
    return 0;
  }

  const hashrateHps = hashrateTHs * 1_000_000_000_000;
  const shareOfNetwork = hashrateHps / networkStats.networkHashrateHps;
  const blocksExpected = networkStats.blocksPerDay * durationDays;

  return shareOfNetwork * blocksExpected * networkStats.blockReward;
}
