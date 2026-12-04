export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.VITEST) return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { startReleasePoller } = await import("@/server/version");
  startReleasePoller();
}
