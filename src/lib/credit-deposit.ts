import "server-only";
import { after } from "next/server";
import { prisma } from "./prisma";
import { generateId } from "./generate-id";
import { getCurrencySymbol } from "./currencies";
import { sendEmail } from "./email";
import { depositConfirmedTemplate } from "./email-templates";
import { sendPushNotification } from "./push-notifications";

const PROMO_BONUS_PERCENT = 50; // First deposit only

export interface CreditResult {
  /** False if the deposit had already been credited; nothing was changed */
  credited: boolean;
  amount: number;
  currency: string;
}

/**
 * Complete a paid deposit and credit the user, exactly once.
 *
 * Every route that learns a NOWPayments deposit is paid must come through here.
 * Marking the deposit COMPLETED, adding the money and recording the
 * notification happen in one transaction, so of any number of simultaneous
 * callers one credits it and the rest do nothing. If anything fails, all of it
 * is undone and the caller can safely try again.
 *
 * Only call this once the payment itself has been verified, and from a route
 * handler, as it sends the email and push notification after the response.
 */
export async function creditDeposit(
  depositId: string,
  options: { paymentStatus: string; recoveredBy?: string },
): Promise<CreditResult> {
  const deposit = await prisma.deposit.findUnique({
    where: { id: depositId },
    include: { User: true },
  });
  if (!deposit) throw new Error(`Deposit ${depositId} not found`);
  const user = deposit.User;
  if (!user) throw new Error(`Deposit ${depositId} has no user`);

  const coin = deposit.cryptoCurrency || "BTC";
  const isTraderoom = deposit.targetAsset === "TRADEROOM";
  const assetSymbol =
    deposit.targetAsset && !isTraderoom
      ? deposit.targetAsset.toUpperCase()
      : null;
  const currency = assetSymbol ?? (user.preferredCurrency || "USD");

  if (deposit.status === "COMPLETED") {
    return { credited: false, amount: 0, currency };
  }

  // Outside the transaction, as it waits on another service
  const amount = assetSymbol
    ? Number(deposit.cryptoAmount ?? 0)
    : await convert(
        Number(deposit.amount),
        deposit.currency || "USD",
        currency,
      );
  if (!(amount > 0)) {
    throw new Error(`Deposit ${depositId} has no amount to credit`);
  }

  const receipt = await prisma.$transaction(
    async (tx) => {
      // The database lets only one caller make this change
      const claimed = await tx.deposit.updateMany({
        where: { id: deposit.id, status: { not: "COMPLETED" } },
        data: {
          status: "COMPLETED",
          paymentStatus: options.paymentStatus,
          confirmations: 6,
          updatedAt: new Date(),
        },
      });
      if (claimed.count !== 1) return null;

      // Older versions could move a credited deposit back out of COMPLETED.
      // Its credit notification shows the money was already added.
      const earlierCredit = await tx.notification.findFirst({
        where: {
          userId: user.id,
          type: "DEPOSIT",
          metadata: { path: ["depositId"], equals: deposit.id },
          OR: [
            { title: { contains: "Completed" } },
            { title: { contains: "Bonus" } },
          ],
        },
        select: { id: true },
      });
      if (earlierCredit) return null;

      await tx.portfolio.upsert({
        where: { userId: user.id },
        create: { id: generateId(), userId: user.id },
        update: {},
      });

      let bonus = 0;
      if (assetSymbol) {
        // Assets are one JSON value, so hold the row while rewriting it: two
        // deposits at once would otherwise overwrite each other
        await tx.$queryRaw`SELECT "id" FROM "Portfolio" WHERE "userId" = ${user.id} FOR UPDATE`;
        const portfolio = await tx.portfolio.findUniqueOrThrow({
          where: { userId: user.id },
        });
        const assets = Array.isArray(portfolio.assets)
          ? ([...portfolio.assets] as any[])
          : [];
        const index = assets.findIndex(
          (a) => a?.symbol?.toUpperCase() === assetSymbol,
        );
        if (index >= 0) {
          assets[index] = {
            ...assets[index],
            amount: Number(assets[index].amount || 0) + amount,
          };
        } else {
          assets.push({ symbol: assetSymbol, amount, name: coin });
        }
        await tx.portfolio.update({
          where: { userId: user.id },
          data: { assets },
        });
      } else {
        // Also claimed, so two first deposits can't both get the bonus
        const firstDeposit = await tx.user.updateMany({
          where: { id: user.id, hasClaimedFirstDepositBonus: false },
          data: { hasClaimedFirstDepositBonus: true },
        });
        if (firstDeposit.count === 1) {
          bonus = amount * (PROMO_BONUS_PERCENT / 100);
        }
        const increment = amount + bonus;
        await tx.portfolio.update({
          where: { userId: user.id },
          data: isTraderoom
            ? { traderoomBalance: { increment } }
            : { balance: { increment }, balanceCurrency: currency },
        });
      }

      const text = describe(coin, amount, bonus, currency, {
        isTraderoom,
        isAsset: !!assetSymbol,
      });
      await tx.notification.create({
        data: {
          id: generateId(),
          userId: user.id,
          type: "DEPOSIT",
          title: text.title,
          message: text.message,
          amount: amount + bonus,
          asset: assetSymbol ? coin : currency,
          metadata: {
            depositId: deposit.id,
            transactionId: deposit.paymentId,
            method: deposit.method,
            cryptoCurrency: coin,
            ...(isTraderoom && { target: "TRADEROOM" }),
            ...(assetSymbol && { target: "CRYPTO_ASSET", cryptoAmount: amount }),
            ...(bonus > 0 && {
              bonusAmount: bonus,
              bonusPercent: PROMO_BONUS_PERCENT,
            }),
            ...(options.recoveredBy && { recoveredBy: options.recoveredBy }),
          },
        },
      });

      return { bonus, ...text };
    },
    { maxWait: 10_000, timeout: 20_000 },
  );

  if (!receipt) return { credited: false, amount: 0, currency };

  console.log(
    `✅ Deposit ${deposit.id} credited: ${amount + receipt.bonus} ${currency}`,
  );

  // The money is in. Nothing below may undo that or make a caller retry.
  const copyTrading = (deposit.metadata as any)?.copyTrading;
  if (isTraderoom && copyTrading) {
    await attempt("copy trading", () =>
      startCopyTrading(user.id, deposit.id, copyTrading),
    );
  }

  // Sent after the response: a slow mail server must not keep NOWPayments
  // waiting, or it gives up and sends the message again
  after(async () => {
    if (
      user.email &&
      user.isEmailVerified &&
      user.emailNotifications &&
      user.tradingNotifications
    ) {
      await attempt("email", () =>
        sendEmail({
          to: user.email!,
          subject: `${coin} ${isTraderoom ? "Traderoom " : ""}Deposit Completed - M4 Capital`,
          html: depositConfirmedTemplate(
            user.name || "User",
            assetSymbol ? amount.toFixed(8) : amount.toFixed(2),
            assetSymbol ? coin : currency,
            assetSymbol ? "" : getCurrencySymbol(currency),
            deposit.paymentId || deposit.id,
            false,
          ),
        }),
      );
    }

    await attempt("push notification", () =>
      sendPushNotification(user.id, receipt.title, receipt.message, {
        type: "deposit",
        amount: amount + receipt.bonus,
        asset: assetSymbol ? coin : currency,
        url: "/dashboard",
      }),
    );
  });

  return { credited: true, amount: amount + receipt.bonus, currency };
}

function describe(
  coin: string,
  amount: number,
  bonus: number,
  currency: string,
  kind: { isTraderoom: boolean; isAsset: boolean },
) {
  if (kind.isAsset) {
    return {
      title: `${coin} Deposit Completed`,
      message: `Your deposit of ${amount.toFixed(8)} ${coin} has been credited to your ${coin} holdings.`,
    };
  }
  const symbol = getCurrencySymbol(currency);
  const name = `${coin} ${kind.isTraderoom ? "Traderoom " : ""}Deposit`;
  const place = kind.isTraderoom ? "Traderoom balance" : "account";
  return {
    title: bonus > 0 ? `${name} + Bonus!` : `${name} Completed`,
    message:
      `Your ${coin} deposit of ${symbol}${amount.toFixed(2)} has been successfully credited to your ${place}.` +
      (bonus > 0
        ? ` Plus ${PROMO_BONUS_PERCENT}% bonus: ${symbol}${bonus.toFixed(2)}!`
        : ""),
  };
}

/** Falls back to the unconverted amount if there is no exchange rate */
async function convert(
  amount: number,
  from: string,
  to: string,
): Promise<number> {
  if (from === to) return amount;
  try {
    const response = await fetch(
      `https://api.frankfurter.app/latest?from=${from}&to=${to}`,
    );
    const rate = response.ok ? (await response.json()).rates?.[to] : null;
    if (rate) return amount * rate;
    console.error(`❌ No exchange rate from ${from} to ${to}`);
  } catch (error) {
    console.error("❌ Error converting currency:", error);
  }
  return amount;
}

async function startCopyTrading(userId: string, depositId: string, info: any) {
  const record = await prisma.copyTrading.create({
    data: {
      id: generateId(),
      userId,
      traderName: info.traderName,
      traderImage: info.traderImage,
      winRate: info.winRate,
      profitShare: info.profitShare,
      minDeposit: info.minDeposit,
      depositId,
      status: "ACTIVE",
    },
  });
  await prisma.notification.create({
    data: {
      id: generateId(),
      userId,
      type: "TRADE",
      title: `Now Copying ${info.traderName}!`,
      message: `You are now copying trades from ${info.traderName} (${info.winRate} win rate). You'll earn profits automatically while they take a ${info.profitShare} profit share.`,
      metadata: {
        copyTradingId: record.id,
        traderName: info.traderName,
        traderImage: info.traderImage,
        winRate: info.winRate,
        profitShare: info.profitShare,
      },
    },
  });
  await sendPushNotification(
    userId,
    `Now Copying ${info.traderName}!`,
    `Your copy trading is now active. Start earning with ${info.winRate} win rate trader!`,
    { type: "copy_trading", url: "/copy-trading" },
  );
}

async function attempt(what: string, action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    console.error(`❌ Deposit credited, but ${what} failed:`, error);
  }
}
