import { describe, expect, it } from "vitest";
import { longTextCellType, urlCellType } from "@/registry/default/blocks/data-grid/data-grid";
import { textUrlDemoColumns } from "./data-grid-text-url-demo";

type UrlOptions = Parameters<typeof urlCellType.toDisplayText & {}>[1];
const site = textUrlDemoColumns.find((column) => column.id === "site") as { options: UrlOptions };

describe("text, long text, and URL demo", () => {
  it("shows only a text, a url, and a longText column", () => {
    expect(textUrlDemoColumns.map((column) => column.type)).toEqual(["text", "url", "longText"]);
  });

  it("shows the Site link without the scheme and copies the full URL", () => {
    expect(urlCellType.toDisplayText!("https://example.com/pricing", site.options)).toBe("example.com/pricing");
    expect(urlCellType.toText("https://example.com/pricing", site.options)).toBe("https://example.com/pricing");
  });

  it("renders the javascript: value as plain text", () => {
    expect(urlCellType.href!("javascript:alert(1)", site.options)).toBeNull();
    expect(urlCellType.href!("mailto:hello@example.com", site.options)).toBe("mailto:hello@example.com");
  });

  it("keeps the line breaks of a Notes value", () => {
    expect(longTextCellType.toText("Hero text\nNew photo", undefined)).toBe("Hero text\nNew photo");
  });
});
