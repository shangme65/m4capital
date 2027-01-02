import { sendEmail } from "@/lib/email";
import { sendWebPushToUser } from "@/lib/push-notifications";
import {
  emailButton,
  emailCard,
  emailHero,
  emailTemplate,
} from "@/lib/email-templates";

interface TransferNotificationUser {
  id: string;
  email: string | null;
  name: string | null;
  emailNotifications: boolean;
}

interface TransferNotificationOptions {
  sender: TransferNotificationUser;
  recipient: TransferNotificationUser;
  senderMessage: string;
  recipientMessage: string;
  senderSubject: string;
  recipientSubject: string;
  transactionTimestamp: string;
  senderEmailDetails: TransferEmailDetails;
  recipientEmailDetails: TransferEmailDetails;
}

interface TransferEmailDetails {
  amountDisplay: string;
  assetLabel: string;
  secondaryAmountDisplay?: string;
  senderName: string;
  recipientName: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function detailRow(label: string, value: string): string {
  return `
    <tr>
      <td style="padding: 9px 0; color: #94a3b8; font-size: 13px;">${escapeHtml(label)}</td>
      <td align="right" style="padding: 9px 0; color: #f8fafc; font-size: 13px; font-weight: 600;">${escapeHtml(value)}</td>
    </tr>
  `;
}

function transferEmailHtml(
  direction: "sent" | "received",
  details: TransferEmailDetails,
  transactionTimestamp: string,
): string {
  const isReceived = direction === "received";
  const timestamp = new Date(transactionTimestamp).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const counterparty = isReceived
    ? details.senderName
    : details.recipientName;
  const counterpartyLabel = isReceived ? "From" : "To";
  const amountCard = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 14px 0;">
      <tr>
        <td align="center" style="padding: 22px 16px; background: linear-gradient(135deg, rgba(99,102,241,.16), rgba(139,92,246,.12)); border: 1px solid rgba(139,92,246,.35); border-radius: 14px;">
          <p style="margin: 0 0 6px; color: #94a3b8; font-size: 12px; text-transform: uppercase; letter-spacing: 1px;">${isReceived ? "Amount Received" : "Amount Sent"}</p>
          <p style="margin: 0; color: #ffffff; font-size: 26px; line-height: 1.2; font-weight: 800;">${escapeHtml(details.amountDisplay)}</p>
          ${
            details.secondaryAmountDisplay
              ? `<p style="margin: 8px 0 0; color: #c4b5fd; font-size: 13px;">${escapeHtml(details.secondaryAmountDisplay)}</p>`
              : ""
          }
        </td>
      </tr>
    </table>
  `;
  const detailCard = emailCard(`
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      ${detailRow(counterpartyLabel, counterparty)}
      ${detailRow("Asset", details.assetLabel)}
      ${detailRow("Status", "Completed")}
      ${detailRow("Transaction Time", timestamp)}
    </table>
  `);

  return emailTemplate(`
    ${emailHero(
      isReceived ? "📥" : "📤",
      isReceived ? "Transfer Received" : "Transfer Sent",
      isReceived
        ? `You received a transfer from ${escapeHtml(details.senderName)}`
        : `Your transfer to ${escapeHtml(details.recipientName)} was completed`,
      "success",
    )}
    ${amountCard}
    ${detailCard}
    ${emailButton("View Dashboard", "https://www.m4capital.online/dashboard", true)}
    <p style="margin: 16px 0 0; color: #94a3b8; font-size: 12px; line-height: 1.6;">
      This is an automated M4 Capital transfer notification. If you did not expect this transaction, contact support immediately.
    </p>
  `);
}

export async function sendTransferNotifications({
  sender,
  recipient,
  senderMessage,
  recipientMessage,
  senderSubject,
  recipientSubject,
  transactionTimestamp,
  senderEmailDetails,
  recipientEmailDetails,
}: TransferNotificationOptions): Promise<void> {
  const senderName = sender.name || sender.email || "User";
  const recipientName = recipient.name || recipient.email || "User";

  const deliveries: Array<{ label: string; promise: Promise<unknown> }> = [];

  if (sender.email && sender.emailNotifications) {
    deliveries.push({
      label: "sender email",
      promise: sendEmail({
        to: sender.email,
        subject: senderSubject,
        html: transferEmailHtml(
          "sent",
          senderEmailDetails,
          transactionTimestamp,
        ),
        text: `${senderMessage}\n\nAmount: ${senderEmailDetails.amountDisplay}\nTo: ${senderEmailDetails.recipientName}\nStatus: Completed\nTransaction time: ${new Date(transactionTimestamp).toLocaleString()}`,
      }),
    });
  }

  if (recipient.email && recipient.emailNotifications) {
    deliveries.push({
      label: "recipient email",
      promise: sendEmail({
        to: recipient.email,
        subject: recipientSubject,
        html: transferEmailHtml(
          "received",
          recipientEmailDetails,
          transactionTimestamp,
        ),
        text: `${recipientMessage}\n\nAmount: ${recipientEmailDetails.amountDisplay}\nFrom: ${recipientEmailDetails.senderName}\nStatus: Completed\nTransaction time: ${new Date(transactionTimestamp).toLocaleString()}`,
      }),
    });
  }

  deliveries.push({
    label: "sender push",
    promise: sendWebPushToUser(sender.id, {
      title: "Transfer Sent",
      body: senderMessage,
      icon: "/icons/icon-48.png",
      badge: "/icons/icon-48.png",
      tag: `m4capital-transfer-sent-${transactionTimestamp}`,
      data: {
        url: "/dashboard",
        type: "transfer",
        direction: "sent",
      },
      renotify: false,
      silent: false,
    }),
  });

  deliveries.push({
    label: "recipient push",
    promise: sendWebPushToUser(recipient.id, {
      title: "Transfer Received",
      body: recipientMessage,
      icon: "/icons/icon-48.png",
      badge: "/icons/icon-48.png",
      tag: `m4capital-transfer-received-${transactionTimestamp}`,
      data: {
        url: "/dashboard",
        type: "transfer",
        direction: "received",
      },
      renotify: false,
      silent: false,
    }),
  });

  const results = await Promise.allSettled(
    deliveries.map((delivery) => delivery.promise),
  );
  results.forEach((result, index) => {
    const label = deliveries[index]?.label ?? `delivery ${index + 1}`;
    if (result.status === "rejected") {
      console.error(
        `[Transfer Notifications] ${label} failed:`,
        result.reason,
      );
      return;
    }
    if (
      label.endsWith("email") &&
      typeof result.value === "object" &&
      result.value !== null &&
      "success" in result.value &&
      result.value.success === false
    ) {
      console.error(
        `[Transfer Notifications] ${label} failed:`,
        "error" in result.value ? result.value.error : "Unknown email error",
      );
    } else if (
      label.endsWith("push") &&
      typeof result.value === "object" &&
      result.value !== null &&
      "failed" in result.value &&
      typeof result.value.failed === "number" &&
      result.value.failed > 0
    ) {
      console.error(
        `[Transfer Notifications] ${label} had ${result.value.failed} failed device deliveries`,
      );
    }
  });

  console.log(
    `[Transfer Notifications] Sent delivery requests for ${senderName} -> ${recipientName}`,
  );
}
