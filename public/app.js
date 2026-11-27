// Virtual office front end. Renders whatever the QoderWake engine reports.
// Primary channel is SSE (/api/stream); a poll is the fallback if the stream drops.

const $ = (sel) => document.querySelector(sel);

const AGENT_INDEX = { sales: 0, fulfillment: 1, settlement: 2 };

// Latest runtime flags, read by the toggle handlers.
let lastRuntime = { trafficOn: false, paused: false };

// Human label + colour tone per pipeline status.
const STATUS = {
  received:            ['Received', 'new'],
  validating_payment:  ['Capturing payment', 'work'],
  payment_ok:          ['Payment OK', 'ok'],
  allocating_stock:    ['Allocating code', 'work'],
  delivered:           ['Code delivered', 'ok'],
  out_of_stock:        ['Out of stock', 'warn'],
  booking_revenue:     ['Booking revenue', 'work'],
  processing_refund:   ['Refunding', 'work'],
  completed:           ['Completed', 'done'],
  refunded:            ['Refunded', 'warn'],
};

const money = (cents) => '$' + (cents / 100).toFixed(2);
const time = (t) => new Date(t).toLocaleTimeString([], { hour12: false });

function kpis(c) {
  $('#kpis').innerHTML = `
    ${kpi('Net revenue', money(c.netCents), 'money')}
    ${kpi('Completed', c.completed, 'ok')}
    ${kpi('Refunded', c.refunded, 'warn')}
    ${kpi('In flight', c.active, 'work')}
    ${kpi('Wake ticks', c.tick ?? 0, 'muted')}`;
}

const kpi = (label, value, tone) =>
  `<div class="kpi"><span class="kpi-val ${tone}">${value}</span><span class="kpi-label">${label}</span></div>`;

function agents(list) {
  $('#agents').innerHTML = list.map((a) => {
    const busy = !!a.busy;
    const body = busy
      ? `<div class="agent-working">Working on <b>${a.busy.id}</b> · ${a.busy.product}</div>`
      : `<div class="agent-idle">Idle · waiting for work</div>`;
    return `
      <div class="agent ${busy ? 'busy' : ''}">
        <div class="agent-top">
          <span class="dot ${busy ? 'pulse' : 'idle'}"></span>
          <h3>${a.name}</h3>
        </div>
        <p class="muted">${a.role}</p>
        ${body}
        <div class="agent-stats">
          <span>Queued <b>${a.queueLength}</b></span>
          <span>Handled <b>${a.processed}</b></span>
        </div>
      </div>`;
  }).join('');
}

function dots(order) {
  if (order.phase === 'done') {
    const tone = order.status === 'refunded' ? 'warn' : 'done';
    return `<span class="stages">${[0, 1, 2].map((i) => `<i class="stage ${tone}"></i>`).join('')}</span>`;
  }
  const cur = AGENT_INDEX[order.agent] ?? 0;
  return `<span class="stages">${[0, 1, 2].map((i) => {
    const cls = i < cur ? 'done' : i === cur ? 'active' : '';
    return `<i class="stage ${cls}"></i>`;
  }).join('')}</span>`;
}

function orders(list) {
  const rows = list.slice(0, 16);
  $('#noOrders').style.display = rows.length ? 'none' : 'block';
  $('#orders').innerHTML = rows.map((o) => {
    const [label, tone] = STATUS[o.status] ?? [o.status, 'muted'];
    return `<tr class="row-${tone}">
      <td class="mono">${o.id}</td>
      <td>${o.product}</td>
      <td>${o.qty}</td>
      <td class="mono">${money(o.amountCents)}</td>
      <td>${dots(o)} <span class="status ${tone}">${label}</span></td>
    </tr>`;
  }).join('');
}

function inventory(products) {
  $('#inventory').innerHTML = products.map((p) => `
    <tr class="${p.stock === 0 ? 'row-warn' : ''}">
      <td>${p.name} <span class="pill">${p.category}</span></td>
      <td class="mono">${money(p.priceCents)}</td>
      <td class="stock ${p.stock === 0 ? 'zero' : ''}">${p.stock}</td>
      <td><button class="btn tiny restock" data-id="${p.id}">+5 restock</button></td>
    </tr>`).join('');
  document.querySelectorAll('.restock').forEach((b) =>
    b.addEventListener('click', () => post('/api/restock', { productId: b.dataset.id, qty: 5 })));

  const sel = $('#productSel');
  if (sel.options.length !== products.length) {
    sel.innerHTML = products.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  }
}

function log(entries) {
  $('#log').innerHTML = entries.map((e) => `
    <li class="log-${e.level}">
      <span class="log-time">${time(e.t)}</span>
      <span class="log-agent a-${e.agent}">${e.agent}</span>
      <span class="log-msg">${e.message}</span>
    </li>`).join('');
}

function render(s) {
  if (!s) return;
  kpis({ ...s.company, tick: s.tick });
  agents(s.agents);
  orders(s.orders);
  inventory(s.products);
  log(s.log);
  syncControls(s.runtime);
}

function syncControls(rt) {
  lastRuntime = rt;
  const traffic = $('#trafficBtn');
  traffic.textContent = `Auto-traffic: ${rt.trafficOn ? 'On' : 'Off'}`;
  traffic.classList.toggle('on', rt.trafficOn);
  const wake = $('#wakeBtn');
  wake.textContent = rt.paused ? 'Resume heartbeat' : 'Pause heartbeat';
  wake.classList.toggle('on', !rt.paused);
}

async function post(url, body) {
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    await refresh();
  } catch (e) { /* stream will reconcile */ }
}

async function refresh() {
  try { render(await (await fetch('/api/state')).json()); } catch (e) {}
}

// Wire founder actions.
$('#placeBtn').addEventListener('click', () =>
  post('/api/orders', { productId: $('#productSel').value, qty: Number($('#qtyInput').value) || 1 }));
$('#trafficBtn').addEventListener('click', () => post('/api/traffic', { on: !lastRuntime.trafficOn }));
$('#wakeBtn').addEventListener('click', () => post('/api/wake', { paused: !lastRuntime.paused }));

// Stream with poll fallback.
let es;
function connect() {
  es = new EventSource('/api/stream');
  es.onmessage = (ev) => { try { render(JSON.parse(ev.data)); } catch (e) {} };
  es.onerror = () => { es.close(); setTimeout(startPolling, 1000); };
}
let pollTimer;
function startPolling() {
  refresh();
  pollTimer = setInterval(refresh, 1500);
}
connect();
