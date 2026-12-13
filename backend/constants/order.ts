// Valid values for the order, payment and fulfilment columns, which are plain Strings in the schema
// rather than Prisma enums. The database accepts any string, so these constants are the only thing
// keeping the columns consistent, and every transition must be checked against them.

// UPPERCASE here, unlike PRODUCT_STATUS which is lowercase. These are new tables with no legacy
// rows to match, so they follow the convention used for state machines; Product and BlogPost keep
// lowercase because changing them would mean migrating existing rows for no functional gain.
export const ORDER_STATUS = {
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  CONFIRMED: 'CONFIRMED',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;

export type OrderStatus = (typeof ORDER_STATUS)[keyof typeof ORDER_STATUS];

export const PAYMENT_METHOD = {
  BANK_TRANSFER: 'BANK_TRANSFER', // gomsu: hold stock, wait for the transfer
  COD: 'COD', // petshop: deduct stock now, courier collects cash
  VNPAY: 'VNPAY', // reserved for the payment gateway work
} as const;

export type PaymentMethod = (typeof PAYMENT_METHOD)[keyof typeof PAYMENT_METHOD];

export const PAYMENT_STATUS = {
  PENDING: 'PENDING', // waiting for the customer to pay
  PAID: 'PAID',
  UNPAID: 'UNPAID', // COD — money is collected on delivery
  FAILED: 'FAILED', // a payment was attempted and rejected
  EXPIRED: 'EXPIRED', // never paid: the hold ran out, or the shop cancelled the order first
  REFUND_PENDING: 'REFUND_PENDING', // paid, then cancelled: the shop owes the customer this money
  REFUNDED: 'REFUNDED', // the shop has sent it back
} as const;

export type PaymentStatus = (typeof PAYMENT_STATUS)[keyof typeof PAYMENT_STATUS];

// Which order statuses may follow which. A transition not listed here is rejected rather than
// written, so a bug cannot move an order from CANCELLED back to CONFIRMED and resurrect an order
// whose stock has already been returned. Terminal states map to an empty list on purpose — that is
// what makes them terminal.
export const ORDER_TRANSITIONS: Record<string, readonly string[]> = {
  PENDING_PAYMENT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
} as const;

// How long an unpaid bank-transfer order holds its stock before a cleanup job may cancel it and
// release the reservation. Anything shorter punishes customers who pay by app outside banking
// hours; anything longer keeps scarce hand-made pieces off the shelf for someone who has probably
// changed their mind.
export const PAYMENT_WINDOW_HOURS = 24;

// Expired orders read into memory at a time, oldest first; a run repeats until none are left.
export const SWEEP_BATCH_SIZE = 100;

// How often the cleanup job looks for expired orders. It does not need to be precise — an order
// held fifteen minutes past its deadline harms nobody — and running it rarely keeps the query off
// the database most of the time.
export const SWEEP_INTERVAL_MINUTES = 15;

// Shipping is not calculated yet — no carrier integration exists. This is deliberately a named
// constant rather than a literal 0 inside the total, so the day a real rate table arrives there is
// exactly one place to change, and so a reader can tell this is "not built yet" rather than
// "delivery is free".
export const SHIPPING_FEE_NOT_CALCULATED = 0;

export default {
  ORDER_STATUS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  ORDER_TRANSITIONS,
  PAYMENT_WINDOW_HOURS,
  SWEEP_INTERVAL_MINUTES,
  SWEEP_BATCH_SIZE,
  SHIPPING_FEE_NOT_CALCULATED,
};
