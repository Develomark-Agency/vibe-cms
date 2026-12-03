import type { Issue, Path } from "../../../schema/validate/index.ts";

export function samePath(a: Path, b: Path) {
  return a.length === b.length && a.every((s, i) => String(s) === String(b[i]));
}

export function startsWith(path: Path, prefix: Path) {
  return prefix.every((s, i) => String(s) === String(path[i]));
}

export function issuesUnder(issues: Issue[], path: Path): Issue[] {
  return issues.filter(issue => startsWith(issue.path, path));
}

export function fieldId(path: Path) {
  return `field-${path.join("-")}`;
}
