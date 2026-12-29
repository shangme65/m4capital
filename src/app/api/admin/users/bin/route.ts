import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/middleware/auth";

/**
 * Get all deleted users (bin)
 */
export async function GET(req: Request) {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const users = await prisma.user.findMany({
      where: {
        isDeleted: true,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        accountType: true,
        country: true,
        isDeleted: true,
        createdAt: true,
        KycVerification: {
          select: {
            status: true,
          },
        },
        Portfolio: {
          select: {
            balance: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return NextResponse.json({
      success: true,
      users,
      count: users.length,
    });
  } catch (error) {
    console.error("Error fetching deleted users:", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch deleted users" },
      { status: 500 }
    );
  }
}
