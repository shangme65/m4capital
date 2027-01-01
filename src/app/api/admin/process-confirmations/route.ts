import { generateId } from "@/lib/generate-id";
import { getCurrencySymbol } from "@/lib/currencies";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/middleware/auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/process-confirmations
 * Background job to increment confirmations for pending deposits
 * Should be called every ~3 minutes (20 mins / 6 confirmations)
 */
export async function POST(req: NextRequest) {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    // Get all pending deposits with confirmations < 6
    const pendingDeposits = await prisma.deposit.findMany({
      where: {
        status: "PENDING",
        confirmations: {
          lt: 6,
        },
      },
      include: {
        User: {
          include: {
            Portfolio: true,
          },
        },
      },
    });

    console.log(`📊 Processing ${pendingDeposits.length} pending deposits...`);

    const results = [];

    for (const deposit of pendingDeposits) {
      const newConfirmations = deposit.confirmations + 1;
      const isComplete = newConfirmations >= 6;

      // Update deposit confirmations
      const claimed = await prisma.deposit.updateMany({
        where: {
          id: deposit.id,
          status: "PENDING",
          confirmations: deposit.confirmations,
        },
        data: {
          confirmations: newConfirmations,
          status: isComplete ? "COMPLETED" : "PENDING",
        },
      });
      // Another request has handled it since it was read
      if (claimed.count !== 1) continue;

      // Update notification
      const existingNotification = await prisma.notification.findFirst({
        where: {
          userId: deposit.userId!,
          metadata: {
            path: ["depositId"],
            equals: deposit.id,
          },
        },
        orderBy: {
          createdAt: "desc",
        },
      });

      if (existingNotification) {
        const notifCurrency =
          deposit.User?.preferredCurrency || deposit.currency || "USD";
        const getNotifCurrSymbol = (currency: string): string => {
          const symbols: { [key: string]: string } = {
            USD: "$",
            EUR: "€",
            GBP: "£",
            NGN: "₦",
            ZAR: "R",
            KES: "KSh",
            GHS: "₵",
            BRL: "R$",
          };
          return symbols[currency] || "$";
        };
        await prisma.notification.update({
          where: { id: existingNotification.id },
          data: {
            title: isComplete
              ? `${deposit.targetAsset || notifCurrency} Deposit Confirmed`
              : `Incoming ${deposit.targetAsset || notifCurrency} Deposit`,
            message: isComplete
              ? `Your deposit of ${
                  deposit.targetAsset
                    ? `${deposit.amount} ${deposit.targetAsset}`
                    : `${getNotifCurrSymbol(notifCurrency)}${deposit.amount}`
                } has been confirmed and credited to your account.`
              : `Your deposit of ${
                  deposit.targetAsset
                    ? `${deposit.amount} ${deposit.targetAsset}`
                    : `${getNotifCurrSymbol(notifCurrency)}${deposit.amount}`
                } is being processed. Confirmations: ${newConfirmations}/6`,
            metadata: {
              ...((existingNotification.metadata as any) || {}),
              confirmations: newConfirmations,
              status: isComplete ? "COMPLETED" : "PENDING",
            },
          },
        });
      }

      // If completed, credit the portfolio
      if (isComplete && deposit.User && deposit.User.Portfolio) {
        const portfolio = deposit.User.Portfolio;
        const depositType = (deposit.metadata as any)?.depositType;

        if (depositType === "crypto" && deposit.targetAsset) {
          // Update crypto asset
          const assets = Array.isArray(portfolio.assets)
            ? portfolio.assets
            : [];
          const existingAssetIndex = assets.findIndex(
            (a: any) => a.symbol === deposit.targetAsset
          );

          if (existingAssetIndex >= 0 && assets[existingAssetIndex]) {
            const asset = assets[existingAssetIndex] as any;
            asset.amount += parseFloat(deposit.amount.toString());
          } else {
            assets.push({
              symbol: deposit.targetAsset,
              amount: parseFloat(deposit.amount.toString()),
            });
          }

          await prisma.portfolio.update({
            where: { id: portfolio.id },
            data: { assets },
          });

          console.log(
            `✅ Credited ${deposit.amount} ${deposit.targetAsset} to user ${deposit.User.email}`
          );
        } else {
          // Update balance in the deposit currency
          const depositCurrency = deposit.currency || "USD";
          await prisma.portfolio.update({
            where: { id: portfolio.id },
            data: {
              balance: {
                increment: deposit.amount,
              },
              balanceCurrency: depositCurrency,
            },
          });

          console.log(
            `✅ Credited ${depositCurrency} ${deposit.amount} to user ${deposit.User.email} balance`
          );
        }

        // Create completion notification
        const userCurrency =
          deposit.User.preferredCurrency || deposit.currency || "USD";
        await prisma.notification.create({
          data: {
            id: generateId(),
            userId: deposit.User.id,
            type: "SUCCESS",
            title: `${deposit.targetAsset || userCurrency} Deposit Completed!`,
            message: `Your deposit of ${
              deposit.targetAsset
                ? `${deposit.amount.toFixed(8)} ${deposit.targetAsset}`
                : `${getCurrencySymbol(userCurrency)}${deposit.amount}`
            } has been successfully credited to your account.`,
            amount: deposit.amount,
            asset: deposit.targetAsset || userCurrency,
            metadata: {
              depositId: deposit.id,
              transactionId: deposit.transactionId,
              transactionHash: deposit.transactionHash,
              confirmations: 6,
              status: "COMPLETED",
            },
          },
        });
      }

      results.push({
        depositId: deposit.id,
        confirmations: newConfirmations,
        isComplete,
      });
    }

    return NextResponse.json({
      success: true,
      processed: results.length,
      results,
    });
  } catch (error) {
    console.error("Error processing confirmations:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
