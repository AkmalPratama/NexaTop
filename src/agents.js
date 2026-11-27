// Deterministic agent step definitions. Each agent owns one pipeline stage and
// returns the id of the agent it hands work to (or null when the order is terminal).
// The Sales -> Fulfillment -> Settlement chain is what makes the company "run itself".

import { product, addLog, state, TERMINAL } from './store.js';

function markTerminal(order, status) {
  order.status = status;
  order.phase = 'done';
  order.agent = null;
  order.updatedAt = Date.now();
}

// 1) Sales / intake: capture payment, then hand to fulfillment.
const sales = {
  start(order) {
    order.status = 'validating_payment';
    order.updatedAt = Date.now();
    addLog('sales', `Capturing payment for ${order.id} ($${(order.amountCents / 100).toFixed(2)})`, 'work');
  },
  complete(order) {
    order.status = 'payment_ok';
    order.updatedAt = Date.now();
    addLog('sales', `Payment confirmed for ${order.id}, routing to fulfillment`, 'handoff');
    return 'fulfillment';
  },
};

// 2) Fulfillment: try to allocate a digital code from stock.
const fulfillment = {
  start(order) {
    order.status = 'allocating_stock';
    order.updatedAt = Date.now();
    addLog('fulfillment', `Allocating code for ${order.id} (${order.product})`, 'work');
  },
  complete(order) {
    const p = product(order.productId);
    if (p.stock >= order.qty) {
      p.stock -= order.qty;
      order.result = 'delivered';
      order.status = 'delivered';
      addLog('fulfillment', `Delivered code for ${order.id}, ${p.name} stock now ${p.stock}`, 'handoff');
    } else {
      order.result = 'out_of_stock';
      order.status = 'out_of_stock';
      addLog('fulfillment', `Out of stock for ${order.id} (${p.name}), escalating to settlement for refund`, 'warn');
    }
    order.updatedAt = Date.now();
    return 'settlement';
  },
};

// 3) Settlement: book revenue on delivery, or refund on failure. Always terminal.
const settlement = {
  start(order) {
    if (order.result === 'out_of_stock') {
      order.status = 'processing_refund';
      addLog('settlement', `Refunding ${order.id} ($${(order.amountCents / 100).toFixed(2)})`, 'work');
    } else {
      order.status = 'booking_revenue';
      addLog('settlement', `Booking revenue for ${order.id}`, 'work');
    }
    order.updatedAt = Date.now();
  },
  complete(order) {
    if (order.result === 'out_of_stock') {
      state.company.refundsCents += order.amountCents;
      state.company.refunded += 1;
      markTerminal(order, 'refunded');
      addLog('settlement', `${order.id} refunded. Total refunds $${(state.company.refundsCents / 100).toFixed(2)}`, 'done');
    } else {
      state.company.revenueCents += order.amountCents;
      state.company.completed += 1;
      markTerminal(order, 'completed');
      addLog('settlement', `${order.id} completed. Net revenue $${(state.company.revenueCents / 100).toFixed(2)}`, 'done');
    }
    return null;
  },
};

export const STEPS = { sales, fulfillment, settlement };
export { TERMINAL };
