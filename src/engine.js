// QoderWake: the heartbeat that makes the agents act autonomously.
//
// Every tick, each agent gets woken once: it finishes whatever it is holding,
// hands the result to the next stage's queue, then pulls the next queued job.
// Because earlier stages resolve before later ones, an order advances about one
// stage per tick -- so the founder can watch work move agent-to-agent on its own.

import { state, addLog, AGENTS } from './store.js';
import { STEPS } from './agents.js';

const PIPELINE = ['sales', 'fulfillment', 'settlement'];
const ORDER_BY = (a, b) => b.updatedAt - a.updatedAt; // newest activity first

function handoff(orderId, nextAgent) {
  const order = state.orders.get(orderId);
  if (nextAgent) {
    order.phase = 'queued';
    order.agent = nextAgent;
    order.updatedAt = Date.now();
    state.queues[nextAgent].push(orderId);
  } else {
    order.phase = 'done';
    order.agent = null;
    order.updatedAt = Date.now();
  }
}

export function tick() {
  if (state.runtime.paused) return;
  state.tick += 1;
  for (const agentId of PIPELINE) {
    const agent = STEPS[agentId];

    // 1. Finish the job currently in hand, then hand it on.
    const held = state.busy[agentId];
    if (held) {
      const order = state.orders.get(held);
      const nextAgent = agent.complete(order);
      state.busy[agentId] = null;
      state.processed[agentId] += 1;
      handoff(held, nextAgent);
    }

    // 2. Pull the next queued job and start working on it.
    if (!state.busy[agentId] && state.queues[agentId].length) {
      const nextId = state.queues[agentId].shift();
      const order = state.orders.get(nextId);
      order.phase = 'working';
      order.agent = agentId;
      state.busy[agentId] = nextId;
      agent.start(order);
    }
  }
}

// ---- Founder-facing controls ----

export function setPaused(paused) {
  state.runtime.paused = !!paused;
  addLog('settlement', state.runtime.paused ? 'Founder paused the QoderWake heartbeat — agents idle.' : 'Founder resumed the QoderWake heartbeat.', 'founder');
}

export function setTraffic(on) {
  state.runtime.trafficOn = !!on;
  addLog('sales', state.runtime.trafficOn ? 'Auto-traffic ON: customers will place orders on their own.' : 'Auto-traffic OFF.', 'founder');
}

// ---- Snapshot for the virtual office UI ----

export function snapshot() {
  const orders = [...state.orders.values()].sort(ORDER_BY).slice(0, 40);
  return {
    company: {
      name: state.company.name,
      revenueCents: state.company.revenueCents,
      refundsCents: state.company.refundsCents,
      netCents: state.company.revenueCents - state.company.refundsCents,
      completed: state.company.completed,
      refunded: state.company.refunded,
      active: [...state.orders.values()].filter((o) => o.phase !== 'done').length,
    },
    runtime: state.runtime,
    tick: state.tick,
    products: state.products.map((p) => ({ ...p })),
    agents: PIPELINE.map((id) => ({
      id,
      name: AGENTS.find((a) => a.id === id)?.name ?? id,
      role: AGENTS.find((a) => a.id === id)?.role ?? '',
      busy: state.busy[id] ? (() => { const o = state.orders.get(state.busy[id]); return { id: o.id, product: o.product, status: o.status }; })() : null,
      queueLength: state.queues[id].length,
      processed: state.processed[id],
    })),
    orders,
    log: state.log.slice(0, 40),
  };
}
