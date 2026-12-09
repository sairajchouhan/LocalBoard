export function compareVersions(left: string, right: string): number {
  const parse = (value: string) => {
    const [core = "", pre] = value.replace(/^v/, "").split("-", 2);
    return { parts: core.split(".").map((part) => Number(part) || 0), pre };
  };
  const a = parse(left);
  const b = parse(right);
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const diff = (a.parts[i] ?? 0) - (b.parts[i] ?? 0);
    if (diff) return Math.sign(diff);
  }
  if (a.pre === b.pre) return 0;
  if (a.pre === undefined) return 1;
  if (b.pre === undefined) return -1;
  return a.pre < b.pre ? -1 : 1;
}

