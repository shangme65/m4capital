import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/middleware/auth";

/**
 * Soft delete a user (move to bin)
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    const { error, session } = await requireAdmin();
    if (error) return error;

    const { userId } = await params;

    // Don't allow admins to delete themselves
    if (session.user.id === userId) {
      return NextResponse.json(
        { success: false, error: "Cannot delete your own account" },
        { status: 400 }
      );
    }

    // Soft delete the user
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        isDeleted: true,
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
      message: `User ${user.email} moved to bin`,
    });
  } catch (error) {
    console.error("Error deleting user:", error);
    return NextResponse.json(
      { success: false, error: "Failed to delete user" },
      { status: 500 }
    );
  }
}
