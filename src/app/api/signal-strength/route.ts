import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/middleware/auth";
import { signalState } from "@/lib/signal-strength";

export const dynamic = "force-dynamic";

// Read-only value for the member dashboard. Admins change it through
// /api/admin/signal-strength.
export async function GET(req: NextRequest) {
  const { error } = await requireAuth(req);
  if (error) return error;

  return NextResponse.json({ signalStrength: signalState.signalStrength });
}
