export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startWebDatabaseTelemetry } = await import("./instrumentation-node");
  startWebDatabaseTelemetry();
}
