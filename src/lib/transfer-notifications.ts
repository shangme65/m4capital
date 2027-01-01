import { sendEmail } from "@/lib/email";
import { sendWebPushToUser } from "@/lib/push-notifications";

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
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function emailHtml(message: string, title: string): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827">
      <h2 style="color:#7c3aed">${escapeHtml(title)}</h2>
      <p>${escapeHtml(message)}</p>
      <p style="color:#6b7280;font-size:12px">This is an automated M4 Capital transfer notification.</p>
    </div>
  `;
}

export async function sendTransferNotifications({
  sender,
  recipient,
  senderMessage,
  recipientMessage,
  senderSubject,
  recipientSubject,
  transactionTimestamp,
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
        html: emailHtml(senderMessage, "Transfer Sent"),
        text: `${senderMessage}\n\nTransaction time: ${new Date(transactionTimestamp).toLocaleString()}`,
      }),
    });
  }

  if (recipient.email && recipient.emailNotifications) {
    deliveries.push({
      label: "recipient email",
      promise: sendEmail({
        to: recipient.email,
        subject: recipientSubject,
        html: emailHtml(recipientMessage, "Transfer Received"),
        text: `${recipientMessage}\n\nTransaction time: ${new Date(transactionTimestamp).toLocaleString()}`,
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
