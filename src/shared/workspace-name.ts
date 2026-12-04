/** A Jira site's workspace name, as Linear names a workspace by its organization: the site's own name
 *  ("contentstack.atlassian.net" is "Contentstack"). */
export function siteWorkspaceName(site: string): string {
  const host = site.replace(/^https?:\/\//, "").split("/")[0] ?? "";
  const name = host.replace(/\.(atlassian\.net|jira\.com)$/i, "").split(".")[0] ?? host;
  return name ? name[0]!.toUpperCase() + name.slice(1) : host;
}
