export type ContractorOrderStore = {
  affiliateId: number;
  storeName: string;
  referralCode: string;
};

export type ContractorOrderStoreDecision =
  | { blocked: string }
  | { store: ContractorOrderStore };

/**
 * A contractor buys through the store that approved them, never through a
 * different store's checkout. A house order (storeScope "owner") is attributed
 * to the approving store instead of staying a Old Guys Cabinetry direct order.
 *
 * Null means this checkout is not a contractor with an approving store and the
 * caller keeps its existing attribution.
 */
export function contractorOrderStoreDecision(input: {
  scopeSlug: string;
  affiliateId: number | null;
  approving: ContractorOrderStore | null;
}): ContractorOrderStoreDecision | null {
  if (!input.approving) return null;
  if (input.scopeSlug !== "owner" && input.affiliateId !== input.approving.affiliateId) {
    return {
      blocked: `Your contractor account is approved by ${input.approving.storeName}. Place material orders through that store.`,
    };
  }
  return { store: input.approving };
}
