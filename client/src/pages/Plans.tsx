import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";

type ReturnNotice = { kind: "success" | "cancelled"; text: string };

/**
 * Payment page for the kitchen designer.
 *
 * Consumer plans come from designerAccess.plans ($9.99 five-pack, $169/month,
 * $1,499/year). The $1,199 affiliate website-business plan comes from
 * designerSubscription.plans and is shown separately because it is a different
 * product with its own Stripe purpose.
 *
 * Stripe Checkout is hosted: pressing a button creates the session and the
 * browser leaves for checkout.stripe.com. The success and cancelled URLs point
 * back here, and this page reads the query string on arrival so the customer
 * sees confirmation instead of a bare dashboard.
 */
export default function Plans() {
  const { user, loading } = useAuth();
  const [, navigate] = useLocation();
  const [pendingPlan, setPendingPlan] = useState<string | null>(null);
  const [notice, setNotice] = useState<ReturnNotice | null>(null);

  const params = useMemo(
    () => (typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search)),
    [],
  );

  const consumerPlans = trpc.designerAccess.plans.useQuery();
  const affiliatePlans = trpc.designerSubscription.plans.useQuery();
  const status = trpc.designerAccess.status.useQuery(undefined, { enabled: Boolean(user) });

  const checkout = trpc.designerAccess.startCheckout.useMutation({
    onSuccess: (data) => {
      window.location.href = data.url;
    },
    onError: (error) => {
      setPendingPlan(null);
      toast.error(error.message || "Checkout could not start. Please try again.");
    },
  });

  const affiliateCheckout = trpc.designerSubscription.startCheckout.useMutation({
    onSuccess: (data) => {
      window.location.href = data.url;
    },
    onError: (error) => {
      setPendingPlan(null);
      toast.error(error.message || "Checkout could not start. Please try again.");
    },
  });

  // Stripe sends the customer back here. Report what happened, then re-read the
  // balance so the page is not stale after a successful pack purchase.
  useEffect(() => {
    const access = params.get("access");
    const subscription = params.get("subscription");
    if (access === "success" || subscription === "success") {
      setNotice({ kind: "success", text: "Payment received. Your designs are ready." });
      void status.refetch();
      return;
    }
    if (access === "cancelled" || subscription === "cancelled") {
      setNotice({ kind: "cancelled", text: "Checkout was cancelled. Nothing was charged." });
    }
    // params is memoised; status is deliberately not a dependency here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // SignIn does not read a ?next= parameter, so send people there plainly and
  // let them come back to this page themselves.
  const signInHref = "/signin";
  const busy = checkout.isPending || affiliateCheckout.isPending;

  function buy(kind: "plan" | "affiliate", id: string) {
    if (!user) {
      navigate(signInHref);
      return;
    }
    setPendingPlan(id);
    if (kind === "plan") {
      checkout.mutate({ plan: id as "design_pack_5" | "designer_unlimited_monthly" | "designer_unlimited_yearly" });
    } else {
      affiliateCheckout.mutate({ tier: id as "designer_website" });
    }
  }

  return (
    <div className="container mx-auto max-w-6xl px-4 py-10">
      <header className="mx-auto max-w-2xl text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Choose a plan</h1>
        <p className="mt-3 text-muted-foreground">
          Design kitchens without counting. Three designs are free once your mobile number is verified.
        </p>
      </header>

      {notice && (
        <div
          role="status"
          className={`mx-auto mt-6 max-w-2xl rounded-md border px-4 py-3 text-sm ${
            notice.kind === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900"
              : "border-amber-300 bg-amber-50 text-amber-900"
          }`}
        >
          {notice.text}
        </div>
      )}

      {user && status.data && (
        <p className="mt-4 text-center text-sm text-muted-foreground">
          {status.data.unlimited
            ? "You have unlimited designs."
            : `${status.data.designsRemaining ?? 0} design${status.data.designsRemaining === 1 ? "" : "s"} remaining.`}
        </p>
      )}

      <section className="mt-10">
        <h2 className="text-xl font-semibold">Designer plans</h2>
        <p className="mt-1 text-sm text-muted-foreground">For homeowners and independent designers.</p>

        {consumerPlans.isLoading ? (
          <div className="mt-8 flex justify-center">
            <Spinner />
          </div>
        ) : consumerPlans.isError ? (
          <p className="mt-6 text-sm text-destructive">
            Plans could not be loaded. Please refresh the page.
          </p>
        ) : (
          <div className="mt-6 grid gap-6 md:grid-cols-3">
            {(consumerPlans.data ?? []).map((plan) => (
              <Card key={plan.id} className="flex flex-col">
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-lg">{plan.name}</CardTitle>
                    {plan.designsIncluded === null && <Badge>Unlimited</Badge>}
                  </div>
                  <CardDescription>{plan.tagline}</CardDescription>
                </CardHeader>
                <CardContent className="flex-1">
                  <p className="text-3xl font-semibold">{plan.priceLabel}</p>
                  <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
                    {(plan.includes ?? []).map((item) => (
                      <li key={item}>• {item}</li>
                    ))}
                  </ul>
                </CardContent>
                <CardFooter>
                  <Button
                    className="w-full"
                    disabled={busy || loading}
                    onClick={() => buy("plan", plan.id)}
                  >
                    {pendingPlan === plan.id && checkout.isPending ? "Starting checkout…" : "Choose plan"}
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="mt-14">
        <h2 className="text-xl font-semibold">Affiliate: website business</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          For the sales team. Includes the designer, your own custom website, and the purchasing club.
        </p>

        {affiliatePlans.isLoading ? (
          <div className="mt-8 flex justify-center">
            <Spinner />
          </div>
        ) : (
          <div className="mt-6 grid gap-6 md:grid-cols-2">
            {(affiliatePlans.data ?? []).map((plan) => (
              <Card key={plan.id} className="flex flex-col">
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-lg">{plan.name}</CardTitle>
                    {plan.recommended && <Badge>Recommended</Badge>}
                  </div>
                  <CardDescription>{plan.tagline}</CardDescription>
                </CardHeader>
                <CardContent className="flex-1">
                  <p className="text-3xl font-semibold">{plan.priceLabel}</p>
                  <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
                    {(plan.includes ?? []).map((item) => (
                      <li key={item}>• {item}</li>
                    ))}
                    {(plan.excludes ?? []).map((item) => (
                      <li key={item} className="line-through opacity-60">
                        • {item}
                      </li>
                    ))}
                  </ul>
                </CardContent>
                <CardFooter>
                  <Button
                    className="w-full"
                    variant="secondary"
                    disabled={busy || loading}
                    onClick={() => buy("affiliate", plan.id)}
                  >
                    {pendingPlan === plan.id && affiliateCheckout.isPending
                      ? "Starting checkout…"
                      : "Choose plan"}
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        )}
      </section>

      <p className="mt-12 text-center text-sm text-muted-foreground">
        Payments are handled by Stripe. Cancel any time from{" "}
        <Link href={user ? "/account" : signInHref} className="underline">
          your account
        </Link>
        .
      </p>
    </div>
  );
}
