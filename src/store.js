// In-memory state for NexaTop. Resets on process restart.

export const AGENTS = [
  { id: 'sales', name: 'Sales Agent', role: 'Order intake & payment capture' },
  { id: 'fulfillment', name: 'Fulfillment Agent', role: 'Stock allocation & delivery' },
  { id: 'settlement', name: 'Settlement Agent', role: 'Revenue booking, refunds & QA' },
];

// Terminal statuses: once an order reaches one of these it leaves the pipeline.
export const TERMINAL = new Set(['completed', 'refunded']);

const state = {
  company: { name: 'NexaTop', revenueCents: 0, refundsCents: 0, completed: 0, refunded: 0 },

  products: [
    { id: 'steam_20', name: 'Steam Wallet $20', category: 'Steam', priceCents: 2000, stock: 3 },
    { id: 'steam_50', name: 'Steam Wallet $50', category: 'Steam', priceCents: 5000, stock: 2 },
    { id: 'gp_10', name: 'Google Play $10', category: 'Google Play', priceCents: 1000, stock: 5 },
    { id: 'gp_25', name: 'Google Play $25', category: 'Google Play', priceCents: 2500, stock: 0 }, // starts sold out -> refund path
  ],

  orders: new Map(), // id -> order
  queues: { sales: [], fulfillment: [], settlement: [] }, // arrays of order ids
  busy: { sales: null, fulfillment: null, settlement: null }, // order id each agent is working, or null
  processed: { sales: 0, fulfillment: 0, settlement: 0 },

  log: [], // newest first
  counters: { order: 1000 },
  tick: 0,
  runtime: {
    paused: false, // QoderWake heartbeat halted by founder
    trafficOn: false, // autonomous customer traffic generator
    wakeMs: 1100, // heartbeat interval -> ~one pipeline stage per tick
    trafficMs: 4000, // how often auto-traffic spawns an order
    ordersSpawned: 0,
  },
};

const now = () => Date.now();

export function product(id) {
  return state.products.find((p) => p.id === id);
}

export function addLog(agentId, message, level = 'info') {
  state.log.unshift({ t: now(), agent: agentId, message, level });
  if (state.log.length > 120) state.log.length = 120;
}

// A new customer order enters at the Sales agent's queue. Founder or auto-traffic calls this.
export function createOrder(productId, qty = 1) {
  const p = product(productId);
  if (!p) return null;
  const amount = p.priceCents * qty;
  state.counters.order += 1;
  const id = `ORD-${state.counters.order}`;
  const order = {
    id,
    productId,
    product: p.name,
    category: p.category,
    qty,
    amountCents: amount,
    phase: 'queued',
    agent: 'sales',
    status: 'received',
    result: null,
    createdAt: now(),
    updatedAt: now(),
  };
  state.orders.set(id, order);
  state.queues.sales.push(id);
  addLog('sales', `New ${p.category} order ${id}: ${qty}x ${p.name}`, 'customer');
  return order;
}

export function randomOrder() {
  const p = state.products[Math.floor(Math.random() * state.products.length)];
  return createOrder(p.id, 1);
}

export function restock(productId, qty) {
  const p = product(productId);
  if (!p) return null;
  p.stock += qty;
  addLog('settlement', `Founder restocked ${qty}x ${p.name} (now ${p.stock})`, 'founder');
  return p;
}

export function setState(field, value) {
  state[field] = value;
}

export { state };
