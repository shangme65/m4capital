import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/middleware/auth";
import { signalState } from "@/lib/signal-strength";

export async function GET(req: NextRequest) {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    return NextResponse.json(signalState);
  } catch (error) {
    console.error("Error fetching signal strength:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const { signalStrength, mode } = await req.json();

    if (
      typeof signalStrength !== "number" ||
      signalStrength < 30 ||
      signalStrength > 95
    ) {
      return NextResponse.json(
        { error: "Invalid signal strength value" },
        { status: 400 }
      );
    }

    signalState.signalStrength = signalStrength;
    
    // Update mode if provided
    if (mode !== undefined) {
      signalState.activeMode = mode;
    }

    return NextResponse.json({
      success: true,
      ...signalState,
    });
  } catch (error) {
    console.error("Error updating signal strength:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
