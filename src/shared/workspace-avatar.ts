/** Linear's initials for an avatar with no picture (`aC.initials` in startup-root): two words give their first letters, more
 *  give the first word's and the last two words', one word gives its first two letters. */
export function linearInitials(name: string): string | null {
  const word = /^\p{Letter}/u;
  const source = name.includes("@") ? name.split("@")[0]!.replace(/\./, " ") : name;
  const words = (source.match(/\S+/g) ?? []).filter((w) => word.test(w));
  const firsts = words.map((w) => w[0]!);
  let initials = source.slice(0, 2);
  if (words.length > 2) initials = firsts[0]! + firsts.slice(-2).join("");
  else if (words.length === 2) initials = firsts[0]! + firsts[1]!;
  return /[A-Za-zÀ-ÿ0-9]+/i.test(initials) ? initials.toUpperCase() : null;
}

/** Linear's initials backgrounds (`Oqe`): 108 LCH colors, 36 hues at three lightnesses, picked by a hash of the model's id. */
export function initialsBackground(id: string): string {
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  const slot = (hash % 36) * 3 + (Math.floor(hash / 36) % 3);
  return `lch(${40 + (slot % 3) * 15}% 60 ${((360 / 36) * Math.floor(slot / 3)) % 360})`;
}

/** A Jira site's workspace name, as Linear names a workspace by its organization: the site's own name
 *  ("contentstack.atlassian.net" is "Contentstack"). */
export function siteWorkspaceName(site: string): string {
  const host = site.replace(/^https?:\/\//, "").split("/")[0] ?? "";
  const name = host.replace(/\.(atlassian\.net|jira\.com)$/i, "").split(".")[0] ?? host;
  return name ? name[0]!.toUpperCase() + name.slice(1) : host;
}
