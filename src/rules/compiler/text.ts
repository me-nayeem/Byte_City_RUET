export function normalizeText(t: string): string {
  const parts = t.normalize("NFC").replace(/[“”„″]/g, '"').split('"');
  return parts
    .map((p, i) =>
      i % 2 === 1 && i < parts.length - 1
        ? p
        : p
            .replace(/[‘’ʼ′]/g, "'")
            .replace(/[–—]/g, "-")
            .replace(/\u00a0/g, " ")
            .replace(/\s+/g, " ")
    )
    .join('"')
    .trim();
}

export function quotedStrings(t: string): string[] {
  return [...normalizeText(t).matchAll(/"([^"]*)"/g)].map((m) => m[1]);
}

export function stripQuoted(t: string): string {
  return t.replace(/"[^"]*"/g, " ");
}

export function unique<T>(xs: T[]): T[] {
  return xs.filter((x, i) => xs.indexOf(x) === i);
}
