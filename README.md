# Subscription Billing Engine

A framework-agnostic billing engine written in TypeScript. No Stripe account
required to run or test it — the money logic is the subject, not the vendor.

## Why this exists

Most "billing integration" walkthroughs call `stripe.checkout.create()` and stop.
The hard parts of billing are not the API calls. They are:

- **Proration** — what does a customer owe when they upgrade on day 17?
- **State transitions** — how did this subscription get from `canceled` to `active`?
- **Idempotency** — the provider retried `invoice.paid` five times; did you charge twice?
- **Dunning** — when do you give up on a failed card and revoke access?

Those four are implemented and tested here.

## Modules

| File | Responsibility |
|---|---|
| `money.ts` | Integer minor units, currency safety, formatting. No floats, ever. |
| `plans.ts` | Immutable plan catalogue. Changing a price creates a new plan. |
| `proration.ts` | Mid-cycle upgrades and seat changes, with exact integer rounding. |
| `state-machine.ts` | Explicit legal transitions; illegal ones throw. |
| `invoice.ts` | Immutable invoices, additive discount/tax line items, credit notes. |
| `dunning.ts` | Configurable retry schedule, then expiry. |
| `webhooks.ts` | Idempotent processing keyed on (event id, handler name). |

## Run it

```bash
npm install
npm test
```

```
✔ 19 tests, 0 failures
```

## Usage

```ts
import { money, calculateProration, InvoiceBuilder } from './dist/index.js';

// Upgrade on day 16 of a 30-day period
const proration = calculateProration({
  oldPlanAmount: money(3000, 'USD'),   // $30.00
  newPlanAmount: money(9000, 'USD'),   // $90.00
  periodStart: new Date('2026-01-01'),
  periodEnd:   new Date('2026-01-31'),
  changedAt:   new Date('2026-01-16'),
});

// unusedCredit: $15.00   newPlanCharge: $45.00   net: $30.00

const invoice = new InvoiceBuilder('cust_1', new Date('2026-01-01'), new Date('2026-02-01'))
  .addItem('Pro plan (prorated)', 'proration', proration.net)
  .applyDiscount('Launch offer', 20)
  .build('inv_1', 0.1); // 10% tax
```

## Design decisions worth defending

**Integer minor units everywhere.** `0.1 + 0.2 !== 0.3` in floating point. In
billing that is not a rounding error, it is a bug report. All amounts are
integers; formatting happens at the boundary.

**Proration rounds each side independently, then nets.** Rounding the net
instead produces invoices where the line items do not add up to the total.
Customers notice.

**`past_due` keeps access.** Cutting service the moment a card fails churns
customers who would have paid two days later. Risk of revenue loss is lower
than the churn cost. Access is revoked only on `expired`.

**Invoices are immutable.** `InvoiceBuilder` produces a frozen snapshot. Fixing
an invoice means issuing a credit note. Rewriting an issued invoice destroys
your audit trail and your tax reporting.

**Idempotency keys include the handler name.** The same webhook legitimately
triggers several handlers (email, provisioning, accounting) and each must see
it exactly once. Keying only on event id breaks that.

## Licence

MIT
