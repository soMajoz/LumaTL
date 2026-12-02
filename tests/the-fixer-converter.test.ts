import { describe, expect, it } from "vitest";
import { convertTheFixerMappingRows } from "../tools/package-builder/src/the-fixer";

describe("The Fixer translation converter", () => {
  it("keeps only QA-approved rows by default and preserves placeholders", () => {
    const result = convertTheFixerMappingRows([
      { classification: "translatable", decoded_text: "Hello {name}", machine_translation_ru: "Привет, {name}", translation_qa: "pass" },
      { classification: "translatable", decoded_text: "Needs review", machine_translation_ru: "Требует проверки", translation_qa: "needs_editor_review" },
      { classification: "translatable", decoded_text: "Broken [value]", machine_translation_ru: "Сломано", translation_qa: "pass" },
    ]);
    expect(result.translations).toEqual({ "Hello {name}": "Привет, {name}" });
    expect(result.excludedNonPass).toBe(1);
    expect(result.excludedInvalidPlaceholders).toBe(1);
  });

  it("reports context collisions and selects the most frequent approved translation", () => {
    const result = convertTheFixerMappingRows([
      { decoded_text: "FUCK!", machine_translation_ru: "БЛЯДЬ!", translation_qa: "pass" },
      { decoded_text: "FUCK!", machine_translation_ru: "БЛЯТЬ!", translation_qa: "pass" },
      { decoded_text: "FUCK!", machine_translation_ru: "БЛЯТЬ!", translation_qa: "pass" },
    ]);
    expect(result.translations["FUCK!"]).toBe("БЛЯТЬ!");
    expect(result.conflicts).toEqual([{ source: "FUCK!", candidates: ["БЛЯДЬ!", "БЛЯТЬ!"] }]);
  });

  it("preserves empty Ren'Py format placeholders", () => {
    const result = convertTheFixerMappingRows([
      { decoded_text: "Page {}", machine_translation_ru: "Страница {}", translation_qa: "pass" },
      { decoded_text: "Broken page {}", machine_translation_ru: "Страница", translation_qa: "pass" },
    ]);
    expect(result.translations).toEqual({ "Page {}": "Страница {}" });
    expect(result.excludedInvalidPlaceholders).toBe(1);
  });
});
