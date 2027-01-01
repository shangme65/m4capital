import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;

    const { searchParams } = new URL(request.url);
    const requestedRange = Number.parseInt(
      searchParams.get("range") ?? "30",
      10,
    );
    const range = [7, 30, 90].includes(requestedRange) ? requestedRange : 30;

    const since = new Date();
    since.setDate(since.getDate() - range);

    // Earnings over time
    const earningsOverTime = await prisma.miningEarning.findMany({
      where: { userId, date: { gte: since } },
      orderBy: { date: "asc" },
    });

    // Earnings by contract/coin
    const earningsByCoin = await prisma.miningEarning.groupBy({
      by: ["currency"],
      where: { userId },
      _sum: { amount: true, amountUsd: true },
    });

    // Contract stats
    const contractStats = await prisma.miningContract.groupBy({
      by: ["status"],
      where: { userId },
      _count: true,
    });

    // Total withdrawals
    const withdrawalStats = await prisma.miningWithdrawal.groupBy({
      by: ["status"],
      where: { userId },
      _sum: { amount: true },
      _count: true,
    });

    // All-time totals
    const allTimeTotals = await prisma.miningEarning.aggregate({
      where: { userId },
      _sum: { amount: true, amountUsd: true },
      _count: true,
    });

    const contractTotals = await prisma.miningContract.aggregate({
      where: { userId },
      _sum: { totalEarned: true },
    });
    const contractTotalEarned = Number(
      contractTotals._sum.totalEarned ?? 0,
    );
    const earningTotal = Number(allTimeTotals._sum.amount ?? 0);

    // Best day (aggregate all earnings for each calendar day)
    const allTimeEarnings = await prisma.miningEarning.findMany({
      where: { userId },
      select: { date: true, amount: true, amountUsd: true, currency: true },
    });
    const earningsByDay = new Map<
      string,
      { date: Date; amount: number; amountUsd: number; currency: string }
    >();
    allTimeEarnings.forEach((earning) => {
      const dayKey = earning.date.toISOString().slice(0, 10);
      const existing = earningsByDay.get(dayKey);
      const amount = Number(earning.amount);
      const amountUsd = Number(earning.amountUsd ?? 0);
      earningsByDay.set(dayKey, {
        date: existing?.date ?? earning.date,
        amount: (existing?.amount ?? 0) + amount,
        amountUsd: (existing?.amountUsd ?? 0) + amountUsd,
        currency: existing?.currency ?? earning.currency,
      });
    });
    const bestDay = [...earningsByDay.values()].sort(
      (a, b) => b.amountUsd - a.amountUsd,
    )[0] ?? null;

    return NextResponse.json({
      earningsOverTime,
      earningsByCoin,
      contractStats,
      withdrawalStats,
      allTimeTotals: {
        amount:
          contractTotalEarned > 0 ? contractTotalEarned : earningTotal,
        amountUsd: allTimeTotals._sum.amountUsd ?? 0,
        count: allTimeTotals._count,
      },
      bestDay,
    });
  } catch (error) {
    console.error("[mining/statistics GET] error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
