import { describe, expect, it } from "vitest";
import { injectMainSeoHead, injectSharedThreeDViewHead } from "./mainSeoHead";

const shell = `<!doctype html><html><head>
  <title>Old Guys Cabinetry</title>
  <meta name="description" content="Old description" />
  <meta property="og:title" content="Old title" />
  <meta name="twitter:title" content="Old title" />
</head><body><div id="root"></div></body></html>`;

describe("main SEO head", () => {
  it("emits crawler-visible public metadata, canonical URL, and organization schema", () => {
    const html = injectMainSeoHead(shell, {
      canonicalUrl: "https://www.cabinetdealz.com/catalog",
      requestPath: "/catalog",
    });

    expect(html).toContain("<title>Cabinet Catalog | Old Guys Cabinetry</title>");
    expect(html).toContain('rel="canonical" href="https://www.cabinetdealz.com/catalog"');
    expect(html).toContain('property="og:url" content="https://www.cabinetdealz.com/catalog"');
    expect(html).toContain('name="robots" content="index, follow, max-image-preview:large"');
    expect(html).toContain('data-main-seo="true"');
  });

  it("publishes the complete-kitchen Designer walkthrough as an indexable public guide", () => {
    const html = injectMainSeoHead(shell, {
      canonicalUrl: "https://www.cabinetdealz.com/designer-guide",
      requestPath: "/designer-guide",
    });

    expect(html).toContain("<title>How to Design a Complete Kitchen | Old Guys Cabinetry</title>");
    expect(html).toContain('content="Follow the Old Guys Cabinetry Designer walkthrough to set room size, place cabinets, plan working zones, select finishes, and review your complete kitchen plan."');
    expect(html).toContain('rel="canonical" href="https://www.cabinetdealz.com/designer-guide"');
    expect(html).toContain('name="robots" content="index, follow, max-image-preview:large"');
  });

  it("places a factual complete-kitchen document in the raw HTML for no-JavaScript crawlers", () => {
    const html = injectMainSeoHead(shell, {
      canonicalUrl: "https://www.cabinetdealz.com/kitchens",
      requestPath: "/kitchens",
    });

    expect(html).toContain('data-main-seo-noscript="true"');
    expect(html).toContain("Plan the kitchen you want to live in");
    expect(html).toContain("Kitchen Packages provide a ready-to-customize starting point");
    expect(html).toContain('href="/bundles"');
    expect(html).toContain('href="/design"');
  });

  it("keeps private design workspaces out of search and avoids public schema", () => {
    const html = injectMainSeoHead(shell, {
      canonicalUrl: "https://www.cabinetdealz.com/design",
      requestPath: "/design",
    });

    expect(html).toContain('name="robots" content="noindex, nofollow"');
    expect(html).not.toContain('data-main-seo="true"');
    expect(html).not.toContain('data-main-seo-noscript="true"');
    expect(html).not.toContain("Plan the kitchen you want to live in");
  });

  it("emits noindex social metadata and a token-scoped preview image for an already authorized shared 3D view", () => {
    const html = injectSharedThreeDViewHead(shell, {
      canonicalUrl: "https://www.cabinetdealz.com/3d/aBcD1234_efGhI56",
      thumbnailUrl: "https://www.cabinetdealz.com/api/shared-3d-preview/aBcD1234_efGhI56.jpg",
    });

    expect(html).toContain("<title>Shared 3D Kitchen View | Old Guys Cabinetry</title>");
    expect(html).toContain('property="og:image" content="https://www.cabinetdealz.com/api/shared-3d-preview/aBcD1234_efGhI56.jpg"');
    expect(html).toContain('name="twitter:image" content="https://www.cabinetdealz.com/api/shared-3d-preview/aBcD1234_efGhI56.jpg"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain('name="robots" content="noindex, nofollow"');
    expect(html).not.toContain("manus-storage");
  });
});
