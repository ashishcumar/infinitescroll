const ITEM_HEIGHT = 210;
const TOTAL_ITEMS = 800;
const VISIBLE_BUFFER = 14;
const POOL_SIZE = 14;

const CONFIG = {
  left: { id: "leftCol", statsId: "statsLeft", label: "Naive (create/destroy)" },
  right: { id: "rightCol", statsId: "statsRight", label: "Twitter-style (reuse)" },
};

function createCardElement() {
  const card = document.createElement("div");
  card.className = "card tweet-card heavy";
  return card;
}

function createRightCardElement(slotId) {
  const card = document.createElement("div");
  card.className = "card tweet-card heavy card--right";
  card._slotId = slotId;
  card.dataset.vIdx = "-1";
  const tweetEl = document.createElement("div");
  tweetEl.className = "content";
  tweetEl.dataset.tweetPart = "";
  tweetEl.textContent = "Tweet #0";
  card.appendChild(tweetEl);
  card._tweetEl = tweetEl;
  return card;
}

function renderCardContent(card, vIdx) {
  card.style.transform = `translateY(${vIdx * ITEM_HEIGHT}px)`;
  if (card._tweetEl) {
    card._tweetEl.textContent = `Tweet #${vIdx}`;
  } else if (!Number.isFinite(card._slotId)) {
    card.innerHTML = `<div class="content">Tweet #${vIdx}</div>`;
  }
}

const updateMetrics = (statsId, m) => {
  const el = document.getElementById(statsId);
  if (!el) return;
  const side = m.chipClass === "naive" ? "left" : "right";
  el.className = `metrics-panel metrics-panel--${side}`;
  const chip = m.chipLabel
    ? `<div class="metric-chip metric-chip--${m.chipClass || "default"}">${m.chipLabel}</div>`
    : "";
  const hint = m.hint ? `<div class="metric-hint">${m.hint}</div>` : "";
  const gcLabel = m.gcPressure === "high" ? "High" : "None";
  const gcRow =
    m.gcPressure == null
      ? ""
      : `<div class="metric-row"><span class="metric-label">GC allocation</span><span class="metric-value metric-value--gc metric-value--gc-${m.gcPressure}">${gcLabel}</span></div>`;
  const domWritesRow =
    m.domWritesLastScroll == null
      ? ""
      : `<div class="metric-row"><span class="metric-label">DOM writes (last scroll)</span><span class="metric-value">${m.domWritesLastScroll}</span></div>`;
  el.innerHTML = `
    ${chip}
    <div class="metric-title">${m.label}</div>
    <div class="metric-row"><span class="metric-label">DOM nodes</span><span class="metric-value">${m.domNodes}</span></div>
    <div class="metric-row"><span class="metric-label">Created</span><span class="metric-value">${m.created}</span></div>
    <div class="metric-row"><span class="metric-label">Destroyed</span><span class="metric-value">${m.destroyed}</span></div>
    ${gcRow}
    ${domWritesRow}
    ${hint}
  `;
};

const initLeft = () => {
  const content = document.getElementById("leftContent");
  const spacer = document.createElement("div");
  spacer.className = "spacer";
  spacer.style.height = `${TOTAL_ITEMS * ITEM_HEIGHT}px`;
  content.appendChild(spacer);

  const active = new Map();
  const m = {
    workTime: 0,
    created: 0,
    destroyed: 0,
    domWritesLastScroll: 0,
    gcPressure: "high",
    label: CONFIG.left.label,
    chipLabel: "Naive",
    chipClass: "naive",
  };

  const update = () => {
    const t0 = performance.now();
    const topIdx = Math.max(0, Math.floor(content.scrollTop / ITEM_HEIGHT));
    const bottomIdx = Math.min(TOTAL_ITEMS, topIdx + VISIBLE_BUFFER);
    const prevCreated = m.created;
    const prevDestroyed = m.destroyed;

    for (const [vIdx, el] of active.entries()) {
      if (vIdx < topIdx || vIdx >= bottomIdx) {
        el.remove();
        active.delete(vIdx);
        m.destroyed++;
      }
    }

    for (let vIdx = topIdx; vIdx < bottomIdx; vIdx++) {
      if (!active.has(vIdx)) {
        const card = createCardElement();
        content.appendChild(card);
        active.set(vIdx, card);
        m.created++;
      }
      const card = active.get(vIdx);
      renderCardContent(card, vIdx);
    }

    m.domWritesLastScroll =
      (m.created - prevCreated) + (m.destroyed - prevDestroyed) + (bottomIdx - topIdx);
    if (active.size > 0) m.reflowTrigger = content.offsetHeight;
    m.workTime = performance.now() - t0;
  };

  content.addEventListener("scroll", update);
  update();

  let lastMetricsUpdate = 0;
  const METRICS_INTERVAL_MS = 100;
  const loop = (now) => {
    const interval = m.workTime > 0.5 ? 50 : METRICS_INTERVAL_MS;
    if (now - lastMetricsUpdate >= interval) {
      lastMetricsUpdate = now;
      updateMetrics(CONFIG.left.statsId, {
        ...m,
        domNodes: content.childElementCount,
        hint: "Creates/destroys nodes → GC pressure on low-end",
      });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
};

const initRight = () => {
  const content = document.getElementById("rightContent");
  const spacer = document.createElement("div");
  spacer.className = "spacer";
  spacer.style.height = `${TOTAL_ITEMS * ITEM_HEIGHT}px`;
  content.appendChild(spacer);

  const pool = Array.from({ length: POOL_SIZE }, (_, i) => {
    const card = createRightCardElement(i + 1);
    content.appendChild(card);
    return card;
  });

  const m = {
    workTime: 0,
    created: POOL_SIZE,
    destroyed: 0,
    domWritesLastScroll: 0,
    gcPressure: "none",
    label: CONFIG.right.label,
    chipLabel: "Reuse",
    chipClass: "reuse",
    hint: "Low-end: reuse = fewer DOM writes, no GC churn",
  };

  let lastTopIdx = null;
  let rafScheduled = false;

  const fullRefresh = (topIdx) => {
    for (let i = 0; i < POOL_SIZE; i++) {
      const vIdx = topIdx + i;
      const card = pool[i];
      if (vIdx >= TOTAL_ITEMS) {
        if (card.dataset.vIdx !== "hidden") {
          card.style.display = "none";
          card.dataset.vIdx = "hidden";
        }
        continue;
      }
      card.style.display = "flex";
      renderCardContent(card, vIdx);
      card.dataset.vIdx = String(vIdx);
    }
  };

  const applySlidingWindow = (prevTop, delta) => {
    let writes = 0;
    if (delta > 0) {
      for (let d = 0; d < delta; d++) {
        const newBottomIdx = prevTop + d + POOL_SIZE;
        if (newBottomIdx >= TOTAL_ITEMS) break;
        const card = pool[0];
        card.style.display = "flex";
        renderCardContent(card, newBottomIdx);
        card.dataset.vIdx = String(newBottomIdx);
        content.appendChild(card);
        pool.push(pool.shift());
        writes += 2;
      }
    } else if (delta < 0) {
      for (let d = 0; d < -delta; d++) {
        const newTopIdx = prevTop - d - 1;
        if (newTopIdx < 0) break;
        const card = pool.at(-1);
        card.style.display = "flex";
        renderCardContent(card, newTopIdx);
        card.dataset.vIdx = String(newTopIdx);
        content.insertBefore(card, pool[0]);
        pool.unshift(pool.pop());
        writes += 2;
      }
    }
    return writes;
  };

  const update = () => {
    rafScheduled = false;
    const t0 = performance.now();
    const topIdx = Math.max(0, Math.floor(content.scrollTop / ITEM_HEIGHT));
    const prevTopIdx = lastTopIdx;
    const delta = prevTopIdx == null ? 0 : topIdx - prevTopIdx;

    const useSlidingWindow =
      prevTopIdx != null &&
      Math.abs(delta) <= POOL_SIZE &&
      topIdx + POOL_SIZE <= TOTAL_ITEMS &&
      prevTopIdx + POOL_SIZE <= TOTAL_ITEMS;

    if (useSlidingWindow) {
      m.domWritesLastScroll = applySlidingWindow(prevTopIdx, delta);
    } else {
      fullRefresh(topIdx);
      m.domWritesLastScroll = POOL_SIZE;
    }

    lastTopIdx = topIdx;
    m.workTime = performance.now() - t0;
  };

  const onScroll = () => {
    if (!rafScheduled) {
      rafScheduled = true;
      requestAnimationFrame(update);
    }
  };
  content.addEventListener("scroll", onScroll, { passive: true });
  update();

  let lastMetricsUpdate = 0;
  const METRICS_INTERVAL_MS = 100;
  const loop = (now = 0) => {
    const interval = m.workTime > 0.5 ? 50 : METRICS_INTERVAL_MS;
    if (now - lastMetricsUpdate >= interval) {
      lastMetricsUpdate = now;
      updateMetrics(CONFIG.right.statsId, {
        ...m,
        domNodes: content.childElementCount,
        hint: m.hint,
      });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
};

document.addEventListener("DOMContentLoaded", () => {
  initLeft();
  initRight();
});
