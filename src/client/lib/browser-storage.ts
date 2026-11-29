type StorageLike = Pick<Storage, "getItem">;

export function readStorage(key: string, storage?: StorageLike): string | null {
  try {
    return (storage ?? localStorage).getItem(key);
  } catch {
    return null;
  }
}

export function decodeStored<T>(raw: string | null, parse: (value: unknown) => T, fallback: T): T {
  try {
    return raw === null ? fallback : parse(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

export function readStored<T>(
  key: string,
  parse: (value: unknown) => T,
  fallback: T,
  storage?: StorageLike,
): T {
  return decodeStored(readStorage(key, storage), parse, fallback);
}

export function readSessionStored<T>(key: string, parse: (value: unknown) => T, fallback: T): T {
  try {
    return decodeStored(sessionStorage.getItem(key), parse, fallback);
  } catch {
    return fallback;
  }
}
