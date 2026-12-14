import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export interface SourceFile {
  /** Repo-relative path with forward slashes, e.g. "src/lib/env.ts". */
  path: string;
  content: string;
}

/** All files under `dir` (repo-relative) matching one of the extensions. */
export function readSourceFiles(dir: string, extensions: readonly string[]): SourceFile[] {
  const root = process.cwd();
  const entries = readdirSync(join(root, dir), { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext)))
    .map((entry) => {
      const absolute = join(entry.parentPath, entry.name);
      return {
        path: relative(root, absolute).split(sep).join("/"),
        content: readFileSync(absolute, "utf8"),
      };
    })
    .sort((x, y) => x.path.localeCompare(y.path));
}
