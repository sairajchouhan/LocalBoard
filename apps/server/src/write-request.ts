import type { Op } from "@localboard/shared/jira-ops";
import type { AdfNode } from "@localboard/shared/document";
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const optionalText = (value: unknown) => value === undefined || typeof value === "string";
const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === "string");
function node(value: unknown, depth = 0): value is AdfNode {
  return depth < 100 && object(value) && typeof value.type === "string" && optionalText(value.text) &&
    (value.attrs === undefined || object(value.attrs)) &&
    (value.version === undefined || typeof value.version === "number") &&
    (value.marks === undefined || (Array.isArray(value.marks) && value.marks.every(mark => object(mark) && typeof mark.type === "string" && (mark.attrs === undefined || object(mark.attrs))))) &&
    (value.content === undefined || (Array.isArray(value.content) && value.content.every(child => node(child, depth + 1))));
}
const document = (value: unknown) => node(value) && value.type === "doc" && value.version === 1;
function fields(value: unknown): value is Extract<Op, { op: "fields" }>["fields"] {
  if (!object(value)) return false;
  return Object.entries(value).every(([key, v]) => {
    switch (key) {
      case "summary": case "descriptionBase": case "descriptionBaseDigest": case "type": case "status": return typeof v === "string";
      case "priority": case "assignee": case "due": case "parent": case "project": return v === null || typeof v === "string";
      case "description": return v === null || typeof v === "string" || document(v);
      case "labels": case "milestones": return texts(v);
      case "estimate": return v === null || (typeof v === "number" && Number.isFinite(v));
      case "labelEdits": return object(v) && texts(v.add) && texts(v.remove);
      default: return false;
    }
  });
}
function op(value: unknown): value is Op {
  if (!object(value)) return false;
  switch (value.op) {
    case "fields": return fields(value.fields);
    case "create": return fields(value.fields) && optionalText(value.client);
    case "status": return typeof value.status === "string";
    case "watcher": return typeof value.id === "string" && typeof value.add === "boolean";
    case "attachment.add": return typeof value.id === "string" && typeof value.name === "string";
    case "attachment.delete": case "comment.delete": return typeof value.id === "string";
    case "rank": return optionalText(value.after) && optionalText(value.before);
    case "delete": return true;
    case "comment": return typeof value.ref === "string" && document(value.body) && optionalText(value.parentId) && optionalText(value.client);
    case "comment.edit": return typeof value.id === "string" && document(value.body);
    case "link": return typeof value.target === "string" && typeof value.kind === "string" && (value.remove === undefined || typeof value.remove === "boolean");
    case "weblink": return typeof value.url === "string" && typeof value.title === "string" && (value.remove === undefined || typeof value.remove === "boolean");
    default: return false;
  }
}
export const isWriteOps = (value: unknown): value is Op[] => Array.isArray(value) && value.length <= 1000 && value.every(op) && value.filter(op => op.op === "create").length <= 1 &&
  !value.some((op, index) => op.op === "create" && index !== 0);
