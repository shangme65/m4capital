import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/middleware/auth";
import {
  findUsersByEmail,
  getOriginAdminEmail,
} from "@/lib/origin-admin";

/**
 * Remove the origin admin account
 * This helps clean up the origin admin if needed
 * Requires a logged-in admin
 */
export async function POST() {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const originAdminEmail = getOriginAdminEmail();

    if (!originAdminEmail) {
      return NextResponse.json(
        {
          success: false,
          error: "Origin admin email not set in environment variables",
        },
        { status: 400 }
      );
    }

    // Find the origin admin
    const matches = await findUsersByEmail(originAdminEmail);
    const adminToRemove =
      matches.find((user) => user.role === "ADMIN") ?? matches[0];

    if (!adminToRemove) {
      return NextResponse.json({
        success: false,
        error: "Origin admin not found in database",
      });
    }

    if (adminToRemove.role !== "ADMIN") {
      return NextResponse.json({
        success: false,
        error: "User found but is not an admin",
      });
    }

    // Hard delete the origin admin and all related data
    // We need to delete in the correct order due to foreign key constraints

    // 1. Delete deposits and withdrawals first
    await prisma.deposit.deleteMany({
      where: { userId: adminToRemove.id },
    });

    await prisma.withdrawal.deleteMany({
      where: { userId: adminToRemove.id },
    });

    // 2. Delete portfolio
    await prisma.portfolio.deleteMany({
      where: { userId: adminToRemove.id },
    });

    // 3. Delete KYC verification if exists
    await prisma.kycVerification.deleteMany({
      where: { userId: adminToRemove.id },
    });

    // 4. Delete sessions and accounts (these have onDelete: Cascade but we'll delete them explicitly)
    await prisma.session.deleteMany({
      where: { userId: adminToRemove.id },
    });

    await prisma.account.deleteMany({
      where: { userId: adminToRemove.id },
    });

    // 5. Finally delete the user
    await prisma.user.delete({
      where: { id: adminToRemove.id },
    });

    return NextResponse.json({
      success: true,
      message: `Permanently deleted origin admin: ${originAdminEmail}`,
      removedAdmin: adminToRemove,
    });
  } catch (error) {
    console.error("Failed to remove origin admin:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to remove origin admin",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
