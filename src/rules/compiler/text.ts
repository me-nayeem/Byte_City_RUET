export function normalizeText(t: string): string {
  return t
    .normalize("NFC")
    .replace(/[‘’ʼ′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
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
