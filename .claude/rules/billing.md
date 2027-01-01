---
paths:
  - "src/pages/routegen/settings/{billing,usage}/**"
  - "src/components/billing/**"
  - "src/data/billing*"
  - "src/lib/billing*"
  - "src/hooks/use-billing*"
---

# Billing

Dodo Payments is the provider. The dashboard sees it only as URLs the server mints (`CreatePortalSession`, `CreateCheckoutSession`). Billing is by usage: a monthly free allowance, then tiers. There is no trial.

## What the server owns

- **No product ID, rate or plan catalog lives in this repo.** `ListPlans` serves the plans, and a subscriber's bill so far is the server's figure, in US cents before tax. `price_cents`, `currency` and `trial_ends_at` are reserved on the wire, and `BILLING_STATUS_TRIALING` is never sent. Don't link pug.sh/pricing for rates until it lists any.
- **An absent field never means 0.** No `included_events` is no allowance, `counted` false is not summed yet, no `up_to_events` is the unbounded last tier, an empty `tier_usage` is not reported yet, and no amounts means the server holds no rates. Drawing any of them as 0 states a figure nobody claimed.
- **Buttons follow the server's `purchasable` and `manageable`**, never a rule of ours. `manageable` isn't implied by the status, since a cancelled org still has invoices. It also reads false on a failed lookup, so it gates only the portal button.
- **A live subscriber's plan list is read-only** (`hasLiveSubscription`), whatever `manageable` says. The server offers every plan on sale, and refuses a second checkout only after the card is charged.

## What the numbers mean

- **There are two periods, and they don't coincide.** Usage runs from the org's billing anniversary (`period_start`, `period_end`). The money runs on the provider's cycle (`current_period_end`), which `tier_usage` covers. Never subtract the allowance from `used_events` and call the rest billable.
- The free allowance warns only an org with no subscription (`allowanceApplies`). A subscriber past it is the plan working as sold.
- **Nothing is enforced.** No event is rejected past the allowance, so every surface that says it was passed also says nothing is being dropped, or it reads as an outage.
- **`past_due` keeps the plan.** Say that the payment failed and that nothing about the plan has changed, in the negative tone, never the caution amber.
- Tier k is always the provider's `tk` meter, the line to check an invoice against, so a row left out never renumbers the rest (`tierRows`).
- **Earlier periods on the usage page are worked out from the running one**, a month at a time from its billing day (`usage-buckets.ts`). After a late payment, or before the subscription, the real invoices can have other dates, which only the server knows. So don't put money or the allowance on them.

## Checkout

- **The return from checkout confirms with the provider, and the poll is only the fallback.** The poll watches our own state, which only a webhook changes, so alone it never ends where the webhook can't reach. `ConfirmCheckout` is idempotent, and the dashboard relies on that. `confirmed: false` means not settled yet, never failed.
- The pending checkout is stamped with its org (`markCheckoutPending`), since another tab can switch orgs while this one is at the provider.
- **The SDK is `dodopayments-checkout`**, imported dynamically and only from `checkout.ts`, with a chunk of its own, or every visitor downloads it. `@dodopayments/react` isn't published. Its `mode` is read off the returned URL's host, since a wrong one silently swallows every checkout event.

## In the app

- Every surface reads `useBilling`, so several mounted together send one request: the billing page and its usage section, the sidebar's meter, the banner above the header, and the settings tabs, for the tab's name.
- Opening the portal expires the cache (`expireBillingAtom`), because the plan changes there.
- Reading is on the viewer floor (`can('read','billing')`), and `create` is admin-only. Where billing is off, the tab is named Usage and holds the event counts alone.
- `formatEvents` and `formatCents` print as the app's language does, never the machine's. Only US dollars are sold.
