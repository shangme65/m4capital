import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { generateId } from "@/lib/generate-id";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { referralCode: true },
    });
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (!user.referralCode) {
      let code = "";
      while (!code) {
        const candidate = generateId()
          .replace(/[^a-zA-Z0-9]/g, "")
          .slice(0, 10)
          .toUpperCase();
        const existing = await prisma.user.findUnique({
          where: { referralCode: candidate },
          select: { id: true },
        });
        if (!existing) code = candidate;
      }
      user = await prisma.user.update({
        where: { id: session.user.id },
        data: { referralCode: code },
        select: { referralCode: true },
      });
    }

    const referredUsers = await prisma.user.findMany({
      where: {
        referredById: session.user.id,
        isDeleted: false,
      },
      select: {
        id: true,
        name: true,
        email: true,
        createdAt: true,
        MiningContract: {
          where: { status: "ACTIVE" },
          select: {
            id: true,
            totalEarned: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const referredIds = referredUsers.map((user) => user.id);
    const earningTotals = await prisma.miningEarning.aggregate({
      where: {
        userId: { in: referredIds },
        status: "PAID",
      },
      _sum: { amount: true, amountUsd: true },
    });
    const commissionAmount = Number(earningTotals._sum.amount ?? 0) * 0.05;
    const commissionUsd = Number(earningTotals._sum.amountUsd ?? 0) * 0.05;

    return NextResponse.json({
      referralCode: user.referralCode,
      referralUrl: `https://m4capital.online/ref/${user.referralCode}`,
      commissionRate: 5,
      referralCount: referredUsers.length,
      commissionAmount,
      commissionUsd,
      referrals: referredUsers.map((referred) => ({
        id: referred.id,
        name: referred.name,
        email: referred.email,
        createdAt: referred.createdAt,
        activeContracts: referred.MiningContract.length,
        contractEarned: referred.MiningContract.reduce(
          (sum, contract) => sum + Number(contract.totalEarned),
          0,
        ),
      })),
    });
  } catch (error) {
    console.error("[mining/referral GET] error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
