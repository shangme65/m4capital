import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { sendWebPushToUser } from "@/lib/push-notifications";

interface MiningContractNotificationOptions {
  userId: string;
  planName: string;
  hashRate: string;
  price: number;
  paymentConfirmed?: boolean;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

export async function sendMiningContractNotifications({
  userId,
  planName,
  hashRate,
  price,
  paymentConfirmed = false,
}: MiningContractNotificationOptions) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      name: true,
      emailNotifications: true,
    },
  });

  if (!user) {
    console.error(
      `[mining-purchase-notifications] User ${userId} not found`,
    );
    return;
  }

  const title = "Mining Contract Activated";
  const message = `Your ${planName} mining contract (${hashRate}) is now active!${paymentConfirmed ? " Payment confirmed." : ""}`;
  const safeUserName = escapeHtml(user.name || "Valued Client");
  const safePlanName = escapeHtml(planName);
  const safeHashRate = escapeHtml(hashRate);

  if (user.emailNotifications && user.email) {
    const emailResult = await sendEmail({
      to: user.email,
      subject: `${title} - M4Capital`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827">
          <h2 style="color:#f97316">Mining Contract Activated</h2>
          <p>Hello ${safeUserName},</p>
          <p>${message}</p>
          <p><strong>Plan:</strong> ${safePlanName}<br><strong>Hashrate:</strong> ${safeHashRate}<br><strong>Price:</strong> $${price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
          <p>Your contract is now active in the F2 Pool Mining dashboard.</p>
        </div>
      `,
      text: `${message}\n\nPlan: ${planName}\nHashrate: ${hashRate}\nPrice: $${price.toFixed(2)}`,
    });

    if (!emailResult.success) {
      console.error(
        "[mining-purchase-notifications] Email failed:",
        emailResult.error,
      );
    }
  }

  try {
    await sendWebPushToUser(userId, {
      title,
      body: message,
      icon: "/icons/icon-48.png",
      badge: "/icons/icon-48.png",
      tag: `m4capital-mining-contract-${Date.now()}`,
      data: {
        url: "/f2pool-mining",
        type: "mining-contract",
      },
      renotify: false,
      silent: false,
    });
  } catch (error) {
    console.error(
      "[mining-purchase-notifications] Web push failed:",
      error,
    );
  }
}
