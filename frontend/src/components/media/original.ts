// Explorer's “Copy as path” produces quoted lines. Semicolons are legal
// inside Windows filenames, so only split unquoted separators.
export function parseMediaPaths(input: string): string[] | null {
  const paths: string[] = [];
  let current = '',
    quoted = false;
  for (const char of input + '\n') {
    if (char === '"') {
      quoted = !quoted;
    } else if (char === '\r' || char === '\n' || (char === ';' && !quoted)) {
      if (quoted) return null;
      const path = current.trim();
      if (path) paths.push(path);
      current = '';
    } else {
      current += char;
    }
  }
  return paths;
}
