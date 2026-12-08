// Preloaded into the dev sidecar (`bun --preload`) only by `bun run profile:startup`. Bun's --cpu-prof writes its
// profile when the process exits normally, and the shell stops its sidecar with SIGTERM, which would otherwise kill the
// server before the profile reaches disk. Turn the shell's stop signals into a normal exit.
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.once(signal, () => process.exit(0));
}
