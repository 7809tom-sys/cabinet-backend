# Coupons and automatic affiliate stores

Two changes ship together:

1. **Self-serve affiliate signup creates the store.** A person who creates an
   account from `/signin?portal=affiliate` is linked to their own storefront on
   first sign-in. The store gets a unique slug, referral code, 40% starting
   markup, the standard storefront default, and `users.role = partner`. An
   admin-created store with the same email is linked instead of duplicated.
   The storefront is created **offline** (`storefrontEnabled = false`) and opens
   automatically when the membership payment webhook activates the membership.
   An unpaid owner cannot turn it on from the dashboard.
2. **Coupon codes are managed in the admin panel.** A new **Sales & Orders →
   Coupons** tab creates percent or fixed-amount codes, limits them to one
   storefront, sets a minimum merchandise subtotal, a usage cap, and a date
   window. It also has a tester that runs the same public validation the cart
   uses.

## Apply the database changes first

The app does not run this file. Paste the three statements from
`docs/sql/0310_coupons.tidb.sql` one at a time in the TiDB Cloud SQL editor, in
order: **STEP 1 CREATE TABLE → STEP 2 ALTER TABLE → STEP 3 seed**. They add the
`coupons` table and the `couponCode` column on the existing
`order_request_commerce_snapshots` table, then insert a harmless `WELCOME10`
test code (10% off, every store, unlimited uses).

> If the editor shows `Table 'cabinet_dealz.coupons' doesn't exist`, STEP 3
> was run before STEP 1. Run STEP 1, then STEP 2, then STEP 3 again. This is a
> statement-order issue, not an application error.

## Test the coupon in the admin panel

1. Open **Admin → Sales & Orders → Coupons**.
2. `WELCOME10` should already be listed after the seed SQL.
3. In **Test a coupon**, enter `WELCOME10`, subtotal `100.00`, leave the store
   on “CabinetDealz / any store”, and click **Run test**. Expect
   `$10.00` off.
4. Create a code with a minimum or a single-store scope and test a subtotal
   below the minimum or another store. Expect the matching refusal message.
5. At cart/order review, enter the code under the merchandise subtotal. The
   discount line appears, tax is calculated on the discounted merchandise, and
   the order submission re-prices the code on the server. The order's payment
   link, Stripe Checkout, Authorize.net charge, receipt, admin total, and
   customer tracking all use the discounted amount.

## Test automatic affiliate signup

1. In a private window open `/signin?portal=affiliate` and choose **Create
   Account**.
2. Use a fresh email, enter a name and optional company, accept the agreement,
   and create the account.
3. Confirm the email if Supabase requires it, then sign in. The account lands
   on `/affiliate`, and **My Store** resolves to a newly created storefront with
   the person's name or company as the store name.
4. Visit `/store/<new-slug>` before paying: it should **not** load publicly, and
   the dashboard should show “Your storefront is not public yet.”
5. Complete the membership checkout. The Stripe webhook sets the membership
   active and turns the storefront on; `/store/<new-slug>` now loads.

If the first storefront provision ever fails, the next sign-in retries the
same idempotent step; the account itself is never blocked.

## What the automated tests cover

Backend (`cabinet-backend`):

```bash
pnpm exec vitest run \
  shared/coupons.test.ts \
  shared/affiliateAutoStore.test.ts \
  server/lib/affiliateSignupProvisioning.test.ts \
  server/routers/coupons.test.ts \
  server/coupons.checkout.test.ts \
  server/lib/orderPaymentLinkAmounts.test.ts \
  server/lib/orderPaymentLinkEmail.test.ts \
  server/lib/orderMoney.test.ts \
  server/lib/orderPaymentLinkPolicy.test.ts \
  server/_core/signupAffiliateAuth.test.ts \
  server/lib/orderReceiptEmail.test.ts \
  server/stripeCheckout.activeOrder.test.ts
```

Result when written: **12 files / 78 tests passed**.

Frontend (`cabinet-frontend`):

```bash
pnpm exec vitest run \
  client/src/components/admin/couponsAdmin.test.ts \
  client/src/components/order/OrderReview.alias.render.test.tsx
```

Result when written: **2 files / 5 tests passed**.

Both production builds also compile:
`pnpm run build:server` (backend) and `pnpm exec vite build` (frontend).

## Deploy order

1. Run `docs/sql/0310_coupons.tidb.sql` against the TiDB database.
2. Deploy `cabinet-backend`.
3. Deploy `cabinet-frontend`.

Deploying the frontend first is safe: the Coupons tab and cart field are
inert until the backend router and the database table exist.
