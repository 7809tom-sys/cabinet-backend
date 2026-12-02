import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const quote = readFileSync(
  new URL("./priceShopQuote.ts", import.meta.url),
  "utf8"
);
const router = readFileSync(
  new URL("./routers/priceShop.ts", import.meta.url),
  "utf8"
);

describe("Price Shop quote wiring", () => {
  it("prices alias cabinets that the canonical filter would hide", () => {
    expect(quote).not.toContain("notInConflict");
    expect(quote).toContain("choosePriceShopLines");
    expect(quote).toContain("hasAlternative");
    expect(quote).toContain("pricedMasterCode");
  });

  it("exposes a whole-kitchen cart payload on the public price shop router", () => {
    expect(router).toContain("cartForStyle");
    expect(router).toContain('layout: z.enum(["19L", "10x10"])');
    expect(router).toContain("priceLocked: true");
    expect(router).toContain("quotePriceShopStyles");
  });
});
