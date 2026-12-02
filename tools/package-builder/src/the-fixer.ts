import { readFileSync } from "node:fs";

export type TheFixerMappingRow = {
  classification?: string;
  decoded_text?: string;
  raw_text?: string;
  machine_translation_ru?: string;
  translation_qa?: string;
};

export type TheFixerConversion = {
  translations: Record<string, string>;
  included: number;
  excludedNonPass: number;
  excludedInvalidPlaceholders: number;
  duplicateRows: number;
  conflicts: Array<{ source: string; candidates: string[] }>;
};

const placeholderPattern = /\{\}|\{[^{}]+\}|\[[^\[\]]+\]|%(?:\([^)]+\))?[a-zA-Z]/g;

function placeholders(value: string): string[] {
  return [...value.matchAll(placeholderPattern)].map((match) => match[0]).sort();
}

function isCompatible(source: string, translation: string): boolean {
  return JSON.stringify(placeholders(source)) === JSON.stringify(placeholders(translation));
}

function candidateRank(row: TheFixerMappingRow): [number, number, string] {
  return [
    row.translation_qa === "pass" ? 1 : 0,
    Number(row.machine_translation_ru?.length ?? 0),
    row.machine_translation_ru ?? "",
  ];
}

export function convertTheFixerMappingRows(
  rows: readonly TheFixerMappingRow[],
  options: { includeNonPass?: boolean } = {},
): TheFixerConversion {
  const includeNonPass = options.includeNonPass ?? false;
  const grouped = new Map<string, TheFixerMappingRow[]>();
  let excludedNonPass = 0;
  let excludedInvalidPlaceholders = 0;
  let duplicateRows = 0;

  for (const row of rows) {
    if (row.classification && row.classification !== "translatable") continue;
    const source = (row.decoded_text ?? row.raw_text ?? "").trim();
    const translation = row.machine_translation_ru ?? "";
    if (!source || !translation.trim()) continue;
    if (!includeNonPass && row.translation_qa !== "pass") {
      excludedNonPass += 1;
      continue;
    }
    if (!isCompatible(source, translation)) {
      excludedInvalidPlaceholders += 1;
      continue;
    }
    const list = grouped.get(source) ?? [];
    if (list.length > 0) duplicateRows += 1;
    list.push({ ...row, decoded_text: source, machine_translation_ru: translation });
    grouped.set(source, list);
  }

  const translations: Record<string, string> = {};
  const conflicts: Array<{ source: string; candidates: string[] }> = [];
  for (const [source, candidates] of grouped) {
    const unique = [...new Set(candidates.map((row) => row.machine_translation_ru ?? ""))];
    if (unique.length > 1) conflicts.push({ source, candidates: unique.sort() });
    const counts = new Map<string, number>();
    for (const candidate of candidates) counts.set(candidate.machine_translation_ru ?? "", (counts.get(candidate.machine_translation_ru ?? "") ?? 0) + 1);
    const selected = [...counts.keys()].sort((left, right) => {
      const leftRows = candidates.filter((row) => row.machine_translation_ru === left);
      const rightRows = candidates.filter((row) => row.machine_translation_ru === right);
      const leftRank = candidateRank(leftRows.sort((a, b) => Number(b.translation_qa === "pass") - Number(a.translation_qa === "pass"))[0]);
      const rightRank = candidateRank(rightRows.sort((a, b) => Number(b.translation_qa === "pass") - Number(a.translation_qa === "pass"))[0]);
      return (rightRank[0] - leftRank[0]) || ((counts.get(right) ?? 0) - (counts.get(left) ?? 0)) || left.localeCompare(right);
    })[0];
    translations[source] = selected;
  }

  return {
    translations: Object.fromEntries(Object.entries(translations).sort(([left], [right]) => left.localeCompare(right))),
    included: Object.keys(translations).length,
    excludedNonPass,
    excludedInvalidPlaceholders,
    duplicateRows,
    conflicts,
  };
}

export function convertTheFixerMappingJsonl(path: string, options: { includeNonPass?: boolean } = {}): TheFixerConversion {
  const rows = readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as TheFixerMappingRow);
  return convertTheFixerMappingRows(rows, options);
}
