import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/**
 * Middleware to check if user is authenticated
 * Returns session if authenticated, null otherwise
 */
export async function requireAuth(request: NextRequest) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.email) {
    return {
      error: NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401 }
      ),
      session: null,
    };
  }

  return { error: null, session };
}

/**
 * Middleware to check if user is an admin
 * Returns session if admin, error response otherwise
 *
 * The role is read from the database: the one in the login cookie can be days
 * old, so a removed or demoted admin would otherwise keep access.
 */
export async function requireAdmin(_request?: Request) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return {
      error: NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401 }
      ),
      session: null,
    };
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true, isDeleted: true },
  });

  if (!user || user.isDeleted || user.role !== "ADMIN") {
    return {
      error: NextResponse.json(
        { success: false, error: "Admin access required" },
        { status: 403 }
      ),
      session: null,
    };
  }

  return { error: null, session };
}

/**
 * Helper to get authenticated user from database
 */
export async function getAuthenticatedUser(prisma: any) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.email) {
    return { error: "Authentication required", user: null };
  }

  const user = await prisma.user.findUnique({
    where: { email: session.user.email },
  });

  if (!user) {
    return { error: "User not found", user: null };
  }

  return { error: null, user };
}
