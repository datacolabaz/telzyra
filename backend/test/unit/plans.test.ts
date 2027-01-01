import { describe, expect, it } from "vitest";
import { PLANS } from "../../src/plans.js";
import { PLANS as WEBSITE_PLANS } from "../../../frontend/src/config/plans.js";

describe("plan catalogue", () => {
  it("is identical in the API and on the website", () => {
    expect(WEBSITE_PLANS).toEqual(PLANS);
  });
});
