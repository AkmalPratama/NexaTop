// NexaTop server: hosts the virtual office UI, the founder's control API, and
// the QoderWake heartbeat + auto-traffic timers that let the agents run themselves.

import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { state, createOrder, randomOrder, restock, product } from './src/store.js';
import { tick, snapshot, setPaused, setTraffic } from './src/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 4000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---- Founder control API ----

app.get('/api/state', (_req, res) => res.json(snapshot()));

app.post('/api/orders', (req, res) => {
  const { productId, qty = 1 } = req.body ?? {};
  if (!product(productId)) return res.status(400).json({ error: 'unknown product' });
  const n = Math.max(1, Math.min(99, parseInt(qty, 10) || 1));
  const order = createOrder(productId, n);
  broadcast();
  res.json({ ok: true, order });
});

app.post('/api/restock', (req, res) => {
  const { productId, qty = 1 } = req.body ?? {};
  if (!product(productId)) return res.status(400).json({ error: 'unknown product' });
  const n = Math.max(1, Math.min(999, parseInt(qty, 10) || 1));
  restock(productId, n);
  broadcast();
  res.json({ ok: true });
});

app.post('/api/traffic', (req, res) => {
  setTraffic(req.body?.on);
  broadcast();
  res.json({ ok: true, trafficOn: state.runtime.trafficOn });
});

app.post('/api/wake', (req, res) => {
  setPaused(req.body?.paused);
  broadcast();
  res.json({ ok: true, paused: state.runtime.paused });
});

// ---- Live stream (Server-Sent Events) ----

const clients = new Set();
app.get('/api/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

function broadcast() {
  const payload = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const client of clients) client.write(payload);
}

// ---- Autonomous timers ----

const wakeTimer = setInterval(() => {
  tick();
  broadcast();
}, state.runtime.wakeMs);

// Traffic only spawns when the founder enabled it; the pipeline itself always ticks.
const trafficTimer = setInterval(() => {
  if (!state.runtime.trafficOn || state.runtime.paused) return;
  const order = randomOrder();
  if (order) state.runtime.ordersSpawned += 1;
}, state.runtime.trafficMs);

app.listen(PORT, () => {
  console.log(`NexaTop virtual office: http://localhost:${PORT}`);
  console.log(`  QoderWake heartbeat every ${state.runtime.wakeMs}ms · auto-traffic every ${state.runtime.trafficMs}ms`);
});

const shutdown = () => {
  clearInterval(wakeTimer);
  clearInterval(trafficTimer);
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
