import { prisma } from "@/lib/prisma";

/** The configured admin email, normalized the same way as at login. */
export function getOriginAdminEmail(): string | undefined {
  return process.env.ORIGIN_ADMIN_EMAIL?.toLowerCase().trim() || undefined;
}

/**
 * Find accounts using this email in any letter case. Social logins store the
 * email as the provider sent it, so an exact match could miss a member.
 */
export async function findUsersByEmail(email: string) {
  const users = await prisma.user.findMany({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true, email: true, name: true, role: true },
  });
  // The database match treats "_" and "%" as wildcards, so compare again here
  return users.filter((user) => user.email?.toLowerCase() === email);
}
