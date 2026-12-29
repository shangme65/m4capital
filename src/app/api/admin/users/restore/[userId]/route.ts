import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/middleware/auth";

/**
 * Restore a user from bin
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const { userId } = await params;

    // Restore the user
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        isDeleted: false,
      },
      select: {
        id: true,
        email: true,
        name: true,
      },
    });

    return NextResponse.json({
      success: true,
      user,
      message: `User ${user.email} restored successfully`,
    });
  } catch (error) {
    console.error("Error restoring user:", error);
    return NextResponse.json(
      { success: false, error: "Failed to restore user" },
      { status: 500 }
    );
  }
}
