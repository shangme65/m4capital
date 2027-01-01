import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { creditDeposit } from "@/lib/credit-deposit";

/**
 * POST /api/admin/recover-deposit
 * Manually recover a deposit that was marked FAILED but actually succeeded
 * For admin use only when webhook fails to process a successful payment
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);

    // Check admin authorization
    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const adminUser = await prisma.user.findUnique({
      where: { email: session.user.email },
    });

    if (!adminUser || adminUser.role !== "ADMIN") {
      return NextResponse.json({ error: "Forbidden - Admin only" }, { status: 403 });
    }

    const { depositId } = await req.json();

    if (!depositId) {
      return NextResponse.json(
        { error: "depositId is required" },
        { status: 400 }
      );
    }

    console.log("🔄 MANUAL DEPOSIT RECOVERY - Admin:", session.user.email);
    console.log("   Deposit ID:", depositId);

    // Find the deposit
    const deposit = await prisma.deposit.findUnique({
      where: { id: depositId },
      include: {
        User: {
          include: {
            Portfolio: true,
          },
        },
      },
    });

    if (!deposit) {
      return NextResponse.json(
        { error: "Deposit not found" },
        { status: 404 }
      );
    }

    console.log("✅ Deposit found:");
    console.log("   User:", deposit.User?.email);
    console.log("   Current status:", deposit.status);
    console.log("   Amount:", deposit.amount, deposit.currency);
    console.log("   Target:", deposit.targetAsset || "REGULAR");

    // Check if already completed
    if (deposit.status === "COMPLETED") {
      return NextResponse.json(
        { error: "Deposit already completed - funds already credited" },
        { status: 400 }
      );
    }

    // Verify user exists
    if (!deposit.User) {
      return NextResponse.json(
        { error: "User not found for this deposit" },
        { status: 404 }
      );
    }

    const result = await creditDeposit(deposit.id, {
      paymentStatus: "finished",
      recoveredBy: session.user.email,
    });

    if (!result.credited) {
      return NextResponse.json(
        { error: "Deposit already completed - funds already credited" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Deposit recovered and credited successfully",
      depositId: deposit.id,
      amount: result.amount,
      currency: result.currency,
      target: deposit.targetAsset || "REGULAR",
      user: deposit.User.email,
    });
  } catch (error) {
    console.error("❌ Recovery error:", error);
    return NextResponse.json(
      { error: "Internal server error", details: String(error) },
      { status: 500 }
    );
  }
}
