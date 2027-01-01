import { generateId } from "@/lib/generate-id";
import { getCurrencySymbol } from "@/lib/currencies";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nowPayments } from "@/lib/nowpayments";
import { creditDeposit } from "@/lib/credit-deposit";

export const dynamic = "force-dynamic";

/**
 * POST /api/payment/webhook
 * Webhook endpoint for NOWPayments IPN callbacks
 */
export async function POST(request: NextRequest) {
  try {
    const signature = request.headers.get("x-nowpayments-sig");
    const body = await request.text();

    console.log("📥 ========== WEBHOOK RECEIVED ==========");
    console.log("📥 Timestamp:", new Date().toISOString());
    console.log("📥 Signature:", signature);
    console.log("📥 Body:", body);
    console.log("📥 Headers:", Object.fromEntries(request.headers.entries()));

    // Parse data first for logging
    let data;
    try {
      data = JSON.parse(body);
      console.log("📥 Parsed data:", JSON.stringify(data, null, 2));
    } catch (parseError) {
      console.error("❌ Failed to parse webhook body:", parseError);
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    // Verify signature
    if (!signature) {
      console.error("❌ Missing signature");
      return NextResponse.json({ error: "Missing signature" }, { status: 400 });
    }

    const ipnSecret = process.env.NOWPAYMENTS_IPN_SECRET;

    console.log("🔑 IPN Secret configured:", !!ipnSecret);

    if (!ipnSecret) {
      // Without the secret anyone could report a deposit as paid
      console.error("❌ NOWPAYMENTS_IPN_SECRET not configured; refusing webhook");
      return NextResponse.json(
        { error: "Webhook not configured" },
        { status: 500 },
      );
    }

    if (!nowPayments.verifyIPNSignature(body, signature, ipnSecret)) {
      console.error("❌ Invalid signature");
      return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
    }

    const {
      payment_id,
      payment_status,
      order_id,
      pay_amount,
      price_amount,
      actually_paid,
      outcome_amount,
    } = data;

    if (!order_id) {
      console.error("❌ Missing order_id in webhook data");
      console.error("Data received:", data);
      return NextResponse.json({ error: "Missing order_id" }, { status: 400 });
    }

    console.log("🔍 Looking for deposit with order_id:", order_id);

    // Find deposit by ID
    const deposit = await prisma.deposit.findUnique({
      where: { id: order_id },
      include: { User: { include: { Portfolio: true } } },
    });

    if (!deposit) {
      console.error("❌ Deposit not found for order_id:", order_id);
      console.error("Searching all deposits to debug...");

      // Debug: List recent deposits
      const recentDeposits = await prisma.deposit.findMany({
        take: 10,
        orderBy: { createdAt: "desc" },
        select: { id: true, paymentId: true, status: true, createdAt: true },
      });
      console.log("Recent deposits:", recentDeposits);

      return NextResponse.json({ error: "Deposit not found" }, { status: 404 });
    }

    console.log("✅ Deposit found:");
    console.log("  - ID:", deposit.id);
    console.log("  - User:", deposit.User?.email);
    console.log("  - Current Status:", deposit.status);
    console.log("  - Amount:", deposit.amount, deposit.currency);
    console.log("  - Payment ID:", deposit.paymentId);

    console.log(
      "💰 Processing deposit:",
      deposit.id,
      "Payment Status:",
      payment_status,
    );

    // Messages can arrive late or twice. Once credited, a deposit stays that way.
    if (deposit.status === "COMPLETED") {
      if (payment_status === "refunded") {
        console.error("⚠️ Refunded after being credited, check:", deposit.id);
      }
      return NextResponse.json({
        success: true,
        message: "Webhook acknowledged (deposit already credited)",
      });
    }

    // Update deposit status based on payment status
    let newStatus = deposit.status;

    console.log("📊 Payment status mapping:");
    console.log("  - Received status:", payment_status);
    console.log("  - Current deposit status:", deposit.status);

    switch (payment_status) {
      case "waiting":
        newStatus = "PENDING";
        console.log("  - New status: PENDING (waiting for payment)");
        // Create initial notification when payment is detected
        if (deposit.status !== "PENDING" && deposit.User) {
          const userCurr = deposit.User.preferredCurrency || "USD";
          const currSym = getCurrencySymbol(userCurr);

          // Convert price_amount (likely in USD) to user's currency
          let displayAmount = price_amount;
          if (userCurr !== "USD") {
            try {
              const ratesResponse = await fetch(
                "https://api.frankfurter.app/latest?from=USD",
              );
              if (ratesResponse.ok) {
                const ratesData = await ratesResponse.json();
                const rate = ratesData.rates[userCurr] || 1;
                displayAmount = price_amount * rate;
              }
            } catch (err) {
              console.error("Error fetching exchange rate:", err);
            }
          }

          await prisma.notification.create({
            data: {
              id: generateId(),
              userId: deposit.User.id,
              type: "DEPOSIT",
              title: `Incoming ${deposit.cryptoCurrency || "BTC"} Deposit`,
              message: `Your deposit of ${actually_paid || pay_amount} ${
                deposit.cryptoCurrency || "BTC"
              } (${currSym}${displayAmount.toFixed(2)}) has been detected and is awaiting confirmations.`,
              amount: Math.round(displayAmount * 100) / 100, // Store pre-converted fiat amount
              asset: userCurr, // Use user's currency for proper display
              metadata: {
                depositId: deposit.id,
                paymentId: payment_id,
                status: "waiting",
                confirmations: 0,
              },
            },
          });
        }
        break;
      case "confirming":
        newStatus = "PROCESSING";
        console.log("  - New status: PROCESSING (confirming on blockchain)");
        // Update notification
        if (deposit.User) {
          const existingNotif = await prisma.notification.findFirst({
            where: {
              userId: deposit.User.id,
              metadata: {
                path: ["depositId"],
                equals: deposit.id,
              },
            },
            orderBy: { createdAt: "desc" },
          });
          if (existingNotif) {
            await prisma.notification.update({
              where: { id: existingNotif.id },
              data: {
                message: `Your deposit is being confirmed on the blockchain. Almost there!`,
                metadata: {
                  ...((existingNotif.metadata as any) || {}),
                  status: "confirming",
                },
              },
            });
          }
        }
        break;
      case "confirmed":
      case "finished":
        newStatus = "COMPLETED";
        console.log("  - New status: COMPLETED (payment confirmed!)");
        break;
      case "failed":
      case "refunded":
      case "expired":
        newStatus = "FAILED";
        console.log("  - New status: FAILED");
        break;
      case "partially_paid":
        newStatus = "PROCESSING";
        console.log("  - New status: PROCESSING (partially paid)");
        break;
      default:
        newStatus = "PENDING";
        console.log(
          "  - New status: PENDING (unknown status:",
          payment_status,
          ")",
        );
    }

    if (newStatus === "COMPLETED") {
      // If this fails nothing is credited, and the error response below makes
      // NOWPayments send the message again
      const { credited } = await creditDeposit(deposit.id, {
        paymentStatus: payment_status,
      });
      console.log(credited ? "✅ Deposit credited" : "⏭️ Already credited");
    } else {
      // Another request may have credited it since it was read above
      await prisma.deposit.updateMany({
        where: { id: deposit.id, status: { not: "COMPLETED" } },
        data: {
          status: newStatus,
          paymentStatus: payment_status,
          confirmations:
            payment_status === "confirming"
              ? Math.min(deposit.confirmations + 1, 5)
              : deposit.confirmations,
        },
      });
    }

    console.log("📤 Sending success response to NowPayments");
    return NextResponse.json({
      success: true,
      message: "Webhook processed successfully",
    });
  } catch (error) {
    console.error("❌❌❌ WEBHOOK PROCESSING ERROR:");
    console.error(error);

    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Webhook processing failed",
      },
      { status: 500 },
    );
  }
}

/**
 * GET /api/payment/webhook
 * Health check endpoint
 */
export async function GET() {
  return NextResponse.json({
    message: "NOWPayments webhook endpoint is active",
    timestamp: new Date().toISOString(),
  });
}
