import { describe, expect, it } from "vitest";
import { searchWords as gridWords } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { searchWords as queryWords } from "./parse-query";

const overCap = Array.from({ length: 40 }, (_, i) => `w${i}`).join(" ");

describe("the query layer splits a search as the grid does", () => {
  it.each([
    "ada  london",
    '"new york" cy',
    "“red apple” pie",
    "„rote Äpfel“ kuchen",
    "«pomme rouge» tarte",
    "「赤い林檎」 パイ",
    '"open phrase',
    "«unclosed words",
    "ada ada london",
    '  "  " x',
    overCap,
  ])("%j", (search) => {
    expect(queryWords(search)).toEqual(gridWords(search));
  });
});
