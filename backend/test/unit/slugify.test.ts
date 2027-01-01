import { describe, expect, it } from "vitest";
import { slugify } from "../../src/auth/auth.service.js";

describe("slugify", () => {
  it.each([
    ["Əli — iş sahəsi", /^eli-is-sahesi-/],
    ["Çalışma Alanı", /^calisma-alani-/],
    ["Şəbnəm Ğ", /^sebnem-g-/],
    ["Пространство", /^workspace-/],
  ])("keeps %s readable", (name, expected) => {
    expect(slugify(name)).toMatch(expected);
    expect(slugify(name)).toMatch(/^[a-z0-9-]+$/);
  });
});
