const pending = new Set<() => void>();

export function onDraftFlush(flush: () => void) {
  pending.add(flush);
  return () => pending.delete(flush);
}

export function flushDrafts() {
  for (const flush of pending) flush();
}
