import "server-only";
import { prisma } from "./prisma";
import { generateId } from "./generate-id";

const ACTION = "2FA_ATTEMPT";
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Count a 2FA code attempt, and say whether the code may be checked at all.
 *
 * Kept in the database because in-memory counters are not shared between
 * serverless instances. The attempt is stored before counting, so parallel
 * guesses cannot all slip in under the limit.
 */
export async function allowTwoFactorAttempt(userId: string): Promise<boolean> {
  const attempt = await prisma.userActivity.create({
    data: {
      id: generateId(),
      userId,
      activityType: "LOGIN",
      action: ACTION,
    },
  });

  const attempts = await prisma.userActivity.count({
    where: {
      userId,
      action: ACTION,
      createdAt: { gt: new Date(Date.now() - WINDOW_MS) },
    },
  });
  if (attempts <= MAX_ATTEMPTS) return true;

  // Refused attempts don't count, so retrying doesn't prolong the wait
  await prisma.userActivity.deleteMany({ where: { id: attempt.id } });
  return false;
}

/** Forget a user's attempts after a successful 2FA login */
export async function clearTwoFactorAttempts(userId: string): Promise<void> {
  await prisma.userActivity.deleteMany({ where: { userId, action: ACTION } });
}
