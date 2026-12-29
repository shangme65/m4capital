export type SignalMode = "none" | "auto" | "strong" | "moderate" | "weak";

// In-memory storage for signal strength (in production, use database).
// Kept on globalThis so the admin and member routes share one value.
const store = globalThis as unknown as {
  signalState?: { signalStrength: number; activeMode: SignalMode };
};

export const signalState = (store.signalState ??= {
  signalStrength: 84,
  activeMode: "auto",
});
