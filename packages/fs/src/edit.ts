export type FileEdit =
  | { kind: 'create'; path: string; content: string }
  | { kind: 'overwrite'; path: string; content: string }
  | { kind: 'replace'; path: string; old: string; new: string; replace_all?: boolean };

export type EditResult =
  | { ok: true; path: string; newContent: string; occurrences: number }
  | { ok: false; path: string; error: EditError; details: string };

export type EditError = 'not_found' | 'ambiguous' | 'file_exists' | 'invalid_path';

export function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) return count;
    count += 1;
    pos = idx + needle.length;
  }
}

export function applyEdit(original: string, edit: FileEdit, fileExists: boolean): EditResult {
  switch (edit.kind) {
    case 'create':
      if (fileExists) {
        return {
          ok: false,
          path: edit.path,
          error: 'file_exists',
          details: `cannot create ${edit.path}: file already exists`,
        };
      }
      return {
        ok: true,
        path: edit.path,
        newContent: edit.content,
        occurrences: 1,
      };

    case 'overwrite':
      return {
        ok: true,
        path: edit.path,
        newContent: edit.content,
        occurrences: 1,
      };

    case 'replace': {
      const count = countOccurrences(original, edit.old);
      if (count === 0) {
        return {
          ok: false,
          path: edit.path,
          error: 'not_found',
          details: `old text not found in ${edit.path}; file may have changed`,
        };
      }
      if (count > 1 && !edit.replace_all) {
        return {
          ok: false,
          path: edit.path,
          error: 'ambiguous',
          details: `found ${count} matches in ${edit.path}; provide more context or set replace_all`,
        };
      }
      const newContent = edit.replace_all
        ? splitAndJoin(original, edit.old, edit.new)
        : replaceOnce(original, edit.old, edit.new);
      return {
        ok: true,
        path: edit.path,
        newContent,
        occurrences: count,
      };
    }
  }
}

function replaceOnce(haystack: string, needle: string, replacement: string): string {
  const idx = haystack.indexOf(needle);
  if (idx === -1) return haystack;
  return haystack.slice(0, idx) + replacement + haystack.slice(idx + needle.length);
}

function splitAndJoin(haystack: string, needle: string, replacement: string): string {
  return haystack.split(needle).join(replacement);
}
