import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function source(path: string): string {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

describe("order and invoice SKUs use the style code, not the alias", () => {
  it("stores the PO SKU from the distributor code, style code, and distributor item code", () => {
    const orders = source("server/routers/orders.ts");
    const formula = "`${sku.distributorCode.toLowerCase()}-${sku.styleCode.toLowerCase()}-${sku.distributorSku.toLowerCase()}`";
    const at = orders.indexOf(formula);
    expect(at).toBeGreaterThan(-1);
    const window = orders.slice(at, at + formula.length);
    expect(window).not.toContain("aliasName");
    expect(window).not.toContain("ourName");
    expect(orders).toContain("styleCode: doorStyles.styleCode");
  });

  it("does not select the customer alias into the SKU lookup", () => {
    const orders = source("server/routers/orders.ts");
    const start = orders.indexOf("distributorCode: distributors.code");
    expect(start).toBeGreaterThan(-1);
    const lookup = orders.slice(start, start + 220);
    expect(lookup).toContain("styleCode: doorStyles.styleCode");
    expect(lookup).not.toContain("aliasName");
    expect(lookup).not.toContain("ourName");
  });

  it("prints an invoice line SKU from the stored platform or distributor SKU", () => {
    const invoice = source("server/lib/invoiceLookup.ts");
    expect(invoice).toContain("COALESCE(platformSku, distributorSku) AS sku");
    expect(invoice).toContain("description AS name");
    expect(invoice).not.toContain("aliasName");
    expect(invoice).not.toContain("ourName");
  });

  it("draws the distributor PO SKU column from the line SKU, separate from the door style label", () => {
    const pdf = source("server/lib/distributorPoPdf.ts");
    expect(pdf).toContain('{ label: "SKU"');
    expect(pdf).toContain("line.sku || \"—\"");
    const skuAt = pdf.indexOf("line.sku || \"—\"");
    const styleAt = pdf.indexOf("line.doorStyle || \"\"");
    expect(skuAt).toBeGreaterThan(-1);
    expect(styleAt).toBeGreaterThan(skuAt);
  });
});
