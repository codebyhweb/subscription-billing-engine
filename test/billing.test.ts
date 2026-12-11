/**
 * The billing behaviours most likely to cost you money if they break.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { money, add, format } from '../dist/money.js';
import { calculateProration, prorateSeatChange } from '../dist/proration.js';
import {
  assertTransition,
  canTransition,
  grantsAccess,
  InvalidTransitionError,
} from '../dist/state-machine.js';
import { InvoiceBuilder, creditNote } from '../dist/invoice.js';
import { DunningPolicy } from '../dist/dunning.js';
import {
  IdempotentWebhookProcessor,
  InMemoryIdempotencyStore,
} from '../dist/webhooks.js';

describe('money', () => {
  test('formats minor units correctly', () => {
    assert.equal(format(money(1099, 'USD')), '$10.99');
    assert.equal(format(money(0, 'USD')), '$0.00');
    assert.equal(format(money(50, 'NGN')), '₦0.50');
  });

  test('rejects non-integer amounts', () => {
    assert.throws(() => money(10.5, 'USD'), /integer in minor units/);
  });

  test('adding different currencies throws', () => {
    assert.throws(() => add(money(100, 'USD'), money(100, 'NGN')), /Currency mismatch/);
  });
});

describe('proration', () => {
  const period = {
    periodStart: new Date('2026-01-01T00:00:00Z'),
    periodEnd: new Date('2026-01-31T00:00:00Z'),
  };

  test('changing plan halfway through credits and charges half of each period', () => {
    const result = calculateProration({
      oldPlanAmount: money(3000, 'USD'),
      newPlanAmount: money(9000, 'USD'),
      ...period,
      changedAt: new Date('2026-01-16T00:00:00Z'),
    });

    // 15 of 30 days remain.
    assert.ok(result.remainingFraction > 0.47 && result.remainingFraction < 0.53);
    assert.equal(result.unusedCredit.amount, 1500);
    assert.equal(result.newPlanCharge.amount, 4500);
    assert.equal(result.net.amount, 3000);
  });

  test('downgrading produces a negative net (customer is owed money)', () => {
    const result = calculateProration({
      oldPlanAmount: money(9000, 'USD'),
      newPlanAmount: money(3000, 'USD'),
      ...period,
      changedAt: new Date('2026-01-16T00:00:00Z'),
    });

    assert.ok(result.net.amount < 0);
  });

  test('changing on the last day charges almost nothing', () => {
    const result = calculateProration({
      oldPlanAmount: money(3000, 'USD'),
      newPlanAmount: money(9000, 'USD'),
      periodStart: new Date('2026-01-01T00:00:00Z'),
      periodEnd: new Date('2026-01-31T00:00:00Z'),
      changedAt: new Date('2026-01-31T00:00:00Z'),
    });

    assert.equal(result.net.amount, 0);
  });

  test('rejects a change date outside the period', () => {
    assert.throws(
      () =>
        calculateProration({
          oldPlanAmount: money(3000, 'USD'),
          newPlanAmount: money(9000, 'USD'),
          ...period,
          changedAt: new Date('2026-03-01T00:00:00Z'),
        }),
      /within the billing period/,
    );
  });

  test('prorates an added seat', () => {
    const charge = prorateSeatChange(
      money(1000, 'USD'),
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-01-31T00:00:00Z'),
      new Date('2026-01-16T00:00:00Z'),
      1,
    );

    assert.ok(charge.amount > 400 && charge.amount < 600);
  });
});

describe('subscription state machine', () => {
  test('allows legitimate transitions', () => {
    assert.equal(canTransition('trialing', 'active'), true);
    assert.equal(canTransition('active', 'past_due'), true);
    assert.equal(canTransition('past_due', 'active'), true);
    assert.equal(canTransition('canceled', 'expired'), true);
  });

  test('blocks illegal transitions', () => {
    assert.equal(canTransition('expired', 'active'), false);
    assert.equal(canTransition('canceled', 'active'), false);
    assert.throws(() => assertTransition('expired', 'active'), InvalidTransitionError);
  });

  test('past_due still grants access', () => {
    assert.equal(grantsAccess('active'), true);
    assert.equal(grantsAccess('past_due'), true);
    assert.equal(grantsAccess('expired'), false);
    assert.equal(grantsAccess('canceled'), false);
  });
});

describe('invoices', () => {
  test('builds an invoice with tax applied to the subtotal', () => {
    const invoice = new InvoiceBuilder(
      'cust_1',
      new Date('2026-01-01'),
      new Date('2026-02-01'),
    )
      .addItem('Pro plan', 'subscription', money(10000, 'USD'))
      .addItem('Extra seat', 'seat', money(2000, 'USD'))
      .build('inv_1', 0.1);

    assert.equal(invoice.subtotal.amount, 12000);
    assert.equal(invoice.total.amount, 13200); // 10% tax
    assert.equal(invoice.status, 'open');
  });

  test('percentage discount appears as a negative line item', () => {
    const invoice = new InvoiceBuilder('c', new Date('2026-01-01'), new Date('2026-02-01'))
      .addItem('Pro plan', 'subscription', money(10000, 'USD'))
      .applyDiscount('Launch offer', 20)
      .build('inv_2');

    const discount = invoice.lineItems.find((i) => i.kind === 'discount');
    assert.equal(discount?.amount.amount, -2000);
    assert.equal(invoice.total.amount, 8000);
  });

  test('mixed currencies are rejected', () => {
    assert.throws(
      () =>
        new InvoiceBuilder('c', new Date(), new Date())
          .addItem('a', 'subscription', money(100, 'USD'))
          .addItem('b', 'seat', money(100, 'NGN')),
      /cannot add a NGN line item/,
    );
  });

  test('a credit note cannot exceed the invoice total', () => {
    const invoice = new InvoiceBuilder('c', new Date(), new Date())
      .addItem('Pro', 'subscription', money(1000, 'USD'))
      .build('inv_3');

    assert.throws(() => creditNote(invoice, money(2000, 'USD'), 'oops', 'cn_1'), /exceed/);
    assert.equal(creditNote(invoice, money(500, 'USD'), 'partial', 'cn_2').total.amount, -500);
  });
});

describe('dunning', () => {
  test('retries follow the configured schedule then expire', () => {
    const policy = new DunningPolicy();

    assert.deepEqual(policy.nextAction(1), { action: 'retry', afterDays: 1, attempt: 1 });
    assert.deepEqual(policy.nextAction(2), { action: 'retry', afterDays: 3, attempt: 2 });
    assert.deepEqual(policy.nextAction(3), { action: 'retry', afterDays: 7, attempt: 3 });
    assert.deepEqual(policy.nextAction(4), { action: 'expire', attempt: 4 });
  });

  test('total attempts counts the initial failure', () => {
    assert.equal(new DunningPolicy().totalAttempts(), 4);
  });
});

describe('webhook idempotency', () => {
  test('a retried event is not processed twice', async () => {
    const store = new InMemoryIdempotencyStore();
    const processor = new IdempotentWebhookProcessor(store);
    const event = { id: 'evt_1', type: 'invoice.paid', data: {} };
    let calls = 0;

    const handler = async () => {
      calls += 1;
      return 'credited';
    };

    const first = await processor.process({ event, handlerName: 'credit', handler });
    const second = await processor.process({ event, handlerName: 'credit', handler });

    assert.equal(calls, 1, 'handler must run exactly once');
    assert.deepEqual(first, { processed: true, duplicate: false, value: 'credited' });
    assert.deepEqual(second, { processed: false, duplicate: true, value: 'credited' });
  });

  test('the same event can be seen once per handler', async () => {
    const store = new InMemoryIdempotencyStore();
    const processor = new IdempotentWebhookProcessor(store);
    const event = { id: 'evt_2', type: 'invoice.paid', data: {} };

    const a = await processor.process({
      event,
      handlerName: 'email',
      handler: async () => 'emailed',
    });
    const b = await processor.process({
      event,
      handlerName: 'provision',
      handler: async () => 'provisioned',
    });

    assert.equal(a.processed, true);
    assert.equal(b.processed, true);
    assert.equal(store.size(), 2);
  });
});
