import { existsSync } from "node:fs";
import { join } from "node:path";

/** Existing credentials.env wins. Keep an existing legacy .env, or choose credentials.env for a new instance. */
export function credentialsPath(home: string): string {
  const preferred = join(home, "credentials.env");
  if (existsSync(preferred)) return preferred;
  const legacy = join(home, ".env");
  return existsSync(legacy) ? legacy : preferred;
}
