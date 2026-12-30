import { COOKIE_NAME } from "@shared/const";
import {
  clearLegacyCabinetDealzParentSession,
  getSessionCookieOptions,
} from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import {
  mergeRouters,
  protectedProcedure,
  publicProcedure,
  router,
} from "./_core/trpc";
import { z } from "zod";
import { getDb } from "./db";
import {
  loadAffiliateResolution,
  linkResolvedAffiliateIdentity,
} from "./lib/affiliateAccess";
import {
  resolveSignInDestination,
  shouldLinkAffiliateOnLogin,
  signedInHomeForRole,
} from "@shared/affiliateResolution";
import {
  cabinetsRouter,
  distributorsRouter,
  doorStylesRouter,
  pricingRouter,
} from "./routers/catalog";
import { designRouter } from "./routers/design";
import { designMissingPriceRouter } from "./routers/designMissingPrice";
import { prosRouter } from "./routers/pros";
import { vendorRouter } from "./routers/vendor";
import { ordersRouter } from "./routers/orders";
import { affiliatesRouter } from "./routers/affiliates";
import { affiliateDocumentsRouter } from "./routers/affiliateDocuments";
import { storefrontRouter } from "./routers/storefront";
import { crmRouter } from "./routers/crm";
import { crmEmailRouter } from "./routers/crmEmail";
import { affiliateEmailSettingsRouter } from "./routers/affiliateEmailSettings";
import { locationRouter } from "./routers/location";
import { distributorImportRouter } from "./routers/distributors";
import { distributorPortalRouter } from "./routers/distributorPortal";
import { customersRouter } from "./routers/customers";
import { ocrRouter } from "./routers/ocr";
import { assistantRouter } from "./routers/assistant";
import { skuImagesRouter } from "./routers/skuImages";
import { freightRouter } from "./routers/freight";
import { warehousesRouter } from "./routers/warehouses";
import { pantryRouter } from "./routers/pantry";
import { paymentsRouter } from "./routers/payments";
import { consultationsRouter } from "./routers/consultations";
import { affiliateMembershipRouter } from "./routers/affiliateMembership";
import { designerSubscriptionRouter } from "./routers/designerSubscription";
import { designerAccessRouter } from "./routers/designerAccess";
import { affiliateStorefrontNameRouter } from "./routers/affiliateStorefrontName";
import { siteSettingsRouter } from "./routers/siteSettings";
import { skuAdminRouter } from "./routers/skuAdmin";
import { genericCabinetsRouter } from "./routers/genericCabinets";
import { cabinetOverridesRouter } from "./routers/cabinetOverrides";
import { masterChangesRouter } from "./routers/masterChanges";
import { cabinetRecoveryRouter } from "./routers/cabinetRecovery";
import { emailSettingsRouter } from "./routers/emailSettings";
import { pelicanRouter } from "./routers/pelican";
import { vendorFulfillmentRouter } from "./routers/vendorFulfillment";
import { vendorCodeUploadRouter } from "./routers/vendorCodeUpload";
import { vendorOnboardingRouter } from "./routers/vendorOnboarding";
import { vendorsRouter } from "./routers/vendors";
import { surfacesRouter } from "./routers/surfaces";
import { promotionsRouter } from "./routers/promotions";
import { couponsRouter } from "./routers/coupons";
import { countertopBillingRouter } from "./routers/countertopBilling";
import { googleReviewsRouter } from "./routers/googleReviews";
import { galleryRouter } from "./routers/gallery";
import { analyticsRouter } from "./routers/analytics";
import { fixturePhotoRouter } from "./routers/fixturePhoto";
import { priceShopRouter } from "./routers/priceShop";
import { qboRouter } from "./routers/qbo";
import { pageContentRouter } from "./routers/pageContent";
import { measureSessionsRouter } from "./routers/measureSessions";
import { mediaLibraryRouter } from "./routers/mediaLibrary";
import { bannersRouter } from "./routers/banners";
import { masterSkuRouter } from "./routers/masterSku";
import { cabinetCategoriesRouter } from "./routers/cabinetCategories";
import { cabinet3dPreviewRouter } from "./routers/cabinet3dPreview";
import { catalogImportRouter } from "./routers/catalogImport";
import { installationEstimatesRouter } from "./routers/installationEstimates";
import { laborSheetRouter } from "./routers/laborSheet";
import { roomLayoutsRouter } from "./routers/roomLayouts";
import { favoritesRouter } from "./routers/favorites";
import { countertopPoolRouter } from "./routers/countertopPool";
import { preferredProductsRouter } from "./routers/preferredProducts";
import { designPhotoRendersRouter } from "./routers/designPhotoRenders";
import { generatedDesignImagesRouter } from "./routers/generatedDesignImages";
import { adminStickyNotesRouter } from "./routers/adminStickyNotes";
import { backupsRouter } from "./routers/backups";
import { operationsProvidersRouter } from "./routers/operationsProviders";
import { affiliateLiteratureRouter } from "./routers/affiliateLiterature";
import { affiliateResourcesRouter } from "./routers/affiliateResources";
import { socialPostsRouter } from "./routers/socialPosts";
import { affiliateLegalRouter } from "./routers/affiliateLegal";
import { affiliateSocialRouter } from "./routers/affiliateSocialLinks";
import { affiliateGeneratedImagesRouter } from "./routers/affiliateGeneratedImages";
import { hardwareRouter } from "./routers/hardware";
import { stripeInvoicesRouter } from "./routers/stripeInvoices";
import { affiliateCustomersRouter } from "./routers/affiliateCustomers";
import { customerAccountRouter } from "./routers/customerAccount";
import { designAssistRouter } from "./routers/designAssist";
import { shippingQuotesRouter } from "./routers/shippingQuotes";
import { salesForecastRouter } from "./routers/salesForecast";
import { vendorInventoryRouter } from "./routers/vendorInventory";
import { vendorSamplesRouter } from "./routers/vendorSamples";
import { vendorReferralsRouter } from "./routers/vendorReferrals";
import { crmCleanupRouter } from "./routers/crmCleanup";
import { crmOutreachRouter } from "./routers/crmOutreach";
import { cartRemindersRouter } from "./routers/cartReminders";
import { fabShopsRouter } from "./routers/fabShops";
import { doorRenderingAuditRouter } from "./routers/doorRenderingAudit";
import { contractorPortalRouter } from "./routers/contractorPortal";
import { contractorAccessRouter } from "./routers/contractorAccess";
import { orderTrackingRouter } from "./routers/orderTracking";
import { vendorEmailRouter } from "./routers/vendorEmail";
import { aiDoorDescriptionRouter } from "./routers/aiDoorDescription";
import { kitchenRulesRouter } from "./routers/kitchenRules";
import { multiUnitBuilderRouter } from "./routers/multiUnitBuilder";
import { flipMyKitchenRouter } from "./routers/flipMyKitchen";
import { loginTestAccount } from "./lib/loginTestAccount";
import { testAccountsEnabled } from "./lib/testAccounts";

export const appRouter = router({
  system: systemRouter,

  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    // Where to land after a Supabase sign-in. `returnPath` is already
    // validated client-side. Affiliate owners and team members go to their
    // own portal. Admins, and any explicit /admin return, do not.
    signInDestination: protectedProcedure
      .input(z.object({
        returnPath: z.string().max(2048).nullable(),
        portal: z.enum(["affiliate", "contractor", "customer"]).nullable().optional(),
      }))
      .query(async ({ ctx, input }) => {
        const user = ctx.user;
        const returnPath =
          input.returnPath &&
          input.returnPath.startsWith("/") &&
          !input.returnPath.startsWith("//")
            ? input.returnPath
            : signedInHomeForRole(user.role);
        const empty = { access: null, ambiguousAffiliateIds: [], link: null };
        const database = await getDb();
        const resolution = database
          ? await loadAffiliateResolution(database, {
              id: user.id,
              email: user.email ?? null,
            })
          : empty;
        if (
          database &&
          shouldLinkAffiliateOnLogin(user.role, resolution.link)
        ) {
          try {
            await linkResolvedAffiliateIdentity(
              database,
              user.id,
              resolution.link
            );
          } catch (error) {
            console.warn(
              "[Auth] Affiliate identity link skipped",
              error instanceof Error ? error.message : "unknown error"
            );
          }
        }
        const portal = input.portal === "affiliate" || input.portal === "contractor" || input.portal === "customer"
          ? input.portal
          : null;
        return resolveSignInDestination({
          returnPath,
          userRole: user.role,
          resolution,
          portal,
        });
      }),
    testAccountsEnabled: publicProcedure.query(() => ({
      enabled: testAccountsEnabled(process.env.ENABLE_TEST_ACCOUNTS),
    })),
    testLogin: publicProcedure
      .input(z.object({ username: z.string().max(32), password: z.string().max(64) }))
      .mutation(({ input }) => loginTestAccount(input.username, input.password)),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      clearLegacyCabinetDealzParentSession(ctx.req, ctx.res);
      return { success: true } as const;
    }),
  }),

  // Cabinet catalog
  cabinets: cabinetsRouter,
  distributors: distributorsRouter,
  doorStyles: doorStylesRouter,
  pricing: pricingRouter,
  design: designRouter,
  designMissingPrice: designMissingPriceRouter,
  pros: prosRouter,
  vendor: vendorRouter,
  orders: ordersRouter,
  // Admin-issued checkout coupon codes. `validate` is public because the cart
  // preview is anonymous; order submission re-prices the code on the server.
  coupons: couponsRouter,
  // Admin per-state switch: bill the countertop with the order, or keep it a
  // separate quote until confirmed (the default for every state).
  countertopBilling: countertopBillingRouter,
  // Public storefront Google reviews and the owner's write-only credentials.
  googleReviews: googleReviewsRouter,
  affiliates: affiliatesRouter,
  // Affiliate onboarding documents (Feature 3 of 6): driver's license, SSN
  // card, business card, and optional reseller certificate, all in the private
  // bucket behind short-lived signed links.
  affiliateDocuments: affiliateDocumentsRouter,
  storefront: storefrontRouter,
  crm: mergeRouters(crmRouter, crmEmailRouter),
  // Frontend dashboard contract (cabinet-frontend PR 232). Same authorization
  // and same stored row as crm.emailSetup.*, with the dashboard's field names.
  affiliateEmailSettings: affiliateEmailSettingsRouter,
  location: locationRouter,
  distributorAdmin: distributorImportRouter,
  distributorPortal: distributorPortalRouter,
  customers: customersRouter,
  ocr: ocrRouter,
  assistant: assistantRouter,
  skuImages: skuImagesRouter,
  freight: freightRouter,
  warehouses: warehousesRouter,
  pantry: pantryRouter,
  payments: paymentsRouter,
  consultations: consultationsRouter,
  affiliateMembership: affiliateMembershipRouter,
  designerSubscription: designerSubscriptionRouter,
  designerAccess: designerAccessRouter,
  // Final onboarding step: the affiliate claims the website name that publishes
  // their storefront at /store/<slug>. Backend for the frontend onboarding wizard.
  affiliateStorefrontName: affiliateStorefrontNameRouter,
  siteSettings: siteSettingsRouter,
  skuAdmin: skuAdminRouter,
  genericCabinets: genericCabinetsRouter,
  cabinetOverrides: cabinetOverridesRouter,
  masterChanges: masterChangesRouter,
  cabinetRecovery: cabinetRecoveryRouter,
  emailSettings: emailSettingsRouter,
  pelican: pelicanRouter,
  vendorFulfillment: vendorFulfillmentRouter,
  vendorCodeUpload: vendorCodeUploadRouter,
  vendorOnboarding: vendorOnboardingRouter,
  vendors: vendorsRouter,
  surfaces: surfacesRouter,
  promotions: promotionsRouter,
  gallery: galleryRouter,
  analytics: analyticsRouter,
  fixturePhoto: fixturePhotoRouter,
  priceShop: priceShopRouter,
  qbo: qboRouter,
  pageContent: pageContentRouter,
  measureSessions: measureSessionsRouter,
  mediaLibrary: mediaLibraryRouter,
  banners: bannersRouter,
  masterSku: masterSkuRouter,
  cabinetCategories: cabinetCategoriesRouter,
  cabinet3dPreview: cabinet3dPreviewRouter,
  catalogImport: catalogImportRouter,
  installationEstimates: installationEstimatesRouter,
  laborSheet: laborSheetRouter,
  roomLayouts: roomLayoutsRouter,
  favorites: favoritesRouter,
  countertopPool: countertopPoolRouter,
  preferredProducts: preferredProductsRouter,
  designPhotoRenders: designPhotoRendersRouter,
  generatedDesignImages: generatedDesignImagesRouter,
  adminStickyNotes: adminStickyNotesRouter,
  backups: backupsRouter,
  operationsProviders: operationsProvidersRouter,
  affiliateLiterature: affiliateLiteratureRouter,
  affiliateResources: affiliateResourcesRouter,
  socialPosts: socialPostsRouter,
  affiliateLegal: affiliateLegalRouter,
  affiliateSocial: affiliateSocialRouter,
  affiliateGeneratedImages: affiliateGeneratedImagesRouter,
  hardware: hardwareRouter,
  stripeInvoices: stripeInvoicesRouter,
  affiliateCustomers: affiliateCustomersRouter,
  customerAccount: customerAccountRouter,
  designAssist: designAssistRouter,
  shippingQuotes: shippingQuotesRouter,
  salesForecast: salesForecastRouter,
  vendorInventory: vendorInventoryRouter,
  vendorSamples: vendorSamplesRouter,
  vendorReferrals: vendorReferralsRouter,
  crmCleanup: crmCleanupRouter,
  crmOutreach: crmOutreachRouter,
  cartReminders: cartRemindersRouter,
  fabShops: fabShopsRouter,
  doorRenderingAudit: doorRenderingAuditRouter,
  contractorPortal: contractorPortalRouter,
  contractorAccess: contractorAccessRouter,
  orderTracking: orderTrackingRouter,
  vendorEmail: vendorEmailRouter,
  aiDoorDescription: aiDoorDescriptionRouter,
  kitchenRules: kitchenRulesRouter,
  multiUnitBuilder: multiUnitBuilderRouter,
  flipMyKitchen: flipMyKitchenRouter,
  flip: flipMyKitchenRouter,
});

export type AppRouter = typeof appRouter;
