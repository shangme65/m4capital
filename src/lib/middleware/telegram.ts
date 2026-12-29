import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";

/**
 * Only let requests through that carry the bot's shared secret: Telegram sends
 * it with every webhook call, and the webhook passes it on to the command
 * routes. These routes act for whichever Telegram ID is in the body, so
 * without a configured secret everything is refused.
 *
 * Returns an error response to send back, or null if the request is allowed.
 */
export function requireTelegramSecret(request: Request): NextResponse | null {
  const expected = process.env.TELEGRAM_SECRET_TOKEN;
  if (!expected) {
    console.error("TELEGRAM_SECRET_TOKEN not set; refusing Telegram request");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const received = Buffer.from(
    request.headers.get(TELEGRAM_SECRET_HEADER) ?? "",
  );
  const wanted = Buffer.from(expected);
  if (received.length !== wanted.length || !timingSafeEqual(received, wanted)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return null;
}
