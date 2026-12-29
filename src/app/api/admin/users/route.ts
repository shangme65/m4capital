import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/middleware/auth";
import { prisma } from "@/lib/prisma";

// Force dynamic for API routes that use headers
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    // Fetch all active users (not deleted) with essential information
    const users = await prisma.user.findMany({
      where: {
        isDeleted: false,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        accountType: true,
        country: true,
        isOriginAdmin: true,
        preferredCurrency: true,
        assignedStaffId: true,
        adminViewPassword: true,
        Portfolio: {
          select: {
            balance: true,
          },
        },
      },
      orderBy: {
        email: "asc",
      },
    });

    // Transform the data to include balance at the user level for easier frontend consumption
    const usersWithBalance = users.map((user) => ({
      ...user,
      // Never send an admin's password to the browser
      adminViewPassword:
        user.role === "ADMIN" ? null : user.adminViewPassword,
      balance: user.Portfolio?.balance || 0,
      preferredCurrency: user.preferredCurrency || "USD",
      portfolio: undefined, // Remove nested portfolio object
    }));

    return NextResponse.json(usersWithBalance);
  } catch (error) {
    console.error("Error fetching users:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
