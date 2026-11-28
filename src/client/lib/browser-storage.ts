/** Reads a localStorage entry, returning null when missing or unreadable. Callers own the key and its defaults. */
export function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Decodes a saved JSON value and falls back if the entry is absent or cannot be parsed. */
export function decodeStored<T>(raw: string | null, parse: (value: unknown) => T, fallback: T): T {
  try {
    return raw === null ? fallback : parse(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

export function readStored<T>(key: string, parse: (value: unknown) => T, fallback: T): T {
  return decodeStored(readStorage(key), parse, fallback);
}
