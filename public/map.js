/**
 * The AI map: your command center in the middle and the AI tools you connected around it as places, grouped into
 * regions by company. Routes show where your requests go, moving dashes show work running now, and a ring around a
 * place shows how much of its plan limit is used. The closer a place is to the center, the more you used it this month.
 *
 * Drag to move, scroll or use + and − to zoom, search to jump to a place, and switch layers on and off. Everything on
 * the map comes from data the app already has: a place or route with nothing reported is drawn as quiet, never guessed.
 */
export const MAP_LAYERS = { routes: 'Routes', live: 'Live work', team: 'Team hand-offs', limits: 'Plan limits', regions: 'Companies' };
const MIN_K = 0.3;
const MAX_K = 3.2;
const HUB_R = 32;
const LAND = 24; // how far a company's land reaches around each of its places
const NARROW = 640; // below this width the layers fold into a menu and the marks shrink a little

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r1 = (n) => Math.round(n * 10) / 10;

// ── Model: places and routes in map coordinates ──────────────────────────────────────────────────────────────────
function engineIdOf(t) {
  if (t.kind === 'builtin') return 'claude-api';
  return t.engine?.id ?? t.adapter;
}

/** Work running on each AI: tasks this app runs through it, AI team stages it's doing now, and its live sessions. */
function runningByEngine(data) {
  const out = new Map();
  const add = (id, n = 1) => id && out.set(id, (out.get(id) ?? 0) + n);
  for (const t of data.tasks ?? []) {
    if (t.status !== 'running') continue;
    if (t.team) {
      for (const s of t.team.stages ?? []) if (s.status === 'running') add(s.engine);
    } else if (t.runner && t.runner !== 'team') add(t.runner);
  }
  return out;
}

/** How often work passed from one AI to another inside AI team tasks and Ask all. */
function teamHandoffs(data) {
  const pairs = new Map();
  const add = (a, b) => {
    if (!a || !b || a === b) return;
    const k = [a, b].sort().join('|');
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
  };
  for (const t of data.tasks ?? []) {
    const stages = (t.team?.stages ?? []).filter((s) => s.status === 'done' || s.status === 'running');
    if (!stages.length) continue;
    if (t.team.mode === 'compare') {
      const merge = stages.find((s) => s.key === 'merge');
      if (merge) for (const s of stages) if (s.key !== 'merge') add(s.engine, merge.engine);
    } else {
      for (let i = 1; i < stages.length; i++) add(stages[i - 1].engine, stages[i].engine);
    }
  }
  return [...pairs.entries()].map(([k, count]) => {
    const [a, b] = k.split('|');
    return { a, b, count };
  });
}

export function buildMapModel(data, stats, h) {
  const apiReady = data.engines?.some((e) => e.id === 'claude-api' && e.ready);
  const tools = data.tools.filter((t) => t.enabled !== false && (t.kind !== 'builtin' || apiReady));
  const routed = new Map((stats?.asks?.by_engine ?? []).map((e) => [e.id, e.count]));
  const perf = new Map((stats?.performance ?? []).map((p) => [p.id, p]));
  const running = runningByEngine(data);
  const engines = new Map((data.engines ?? []).map((e) => [e.id, e]));
  const maxTokens = Math.max(1, ...tools.map((t) => t.tokens_mtd ?? 0));
  const maxRouted = Math.max(1, ...routed.values());

  // Companies in a stable order (busiest first), each a contiguous arc around the center.
  const byVendor = new Map();
  for (const t of tools) {
    const v = t.kind === 'builtin' ? 'Anthropic' : t.vendor ?? 'Other';
    if (!byVendor.has(v)) byVendor.set(v, []);
    byVendor.get(v).push(t);
  }
  const vendors = [...byVendor.entries()]
    .map(([vendor, list]) => ({ vendor, list: list.sort((a, b) => (b.tokens_mtd ?? 0) - (a.tokens_mtd ?? 0) || a.name.localeCompare(b.name)), tokens: list.reduce((s, t) => s + (t.tokens_mtd ?? 0), 0) }))
    .sort((a, b) => b.tokens - a.tokens || a.vendor.localeCompare(b.vendor));
  const gap = vendors.length > 1 ? 0.6 : 0;
  const slots = tools.length + gap * vendors.length;
  const step = slots ? (Math.PI * 2) / slots : 0;

  const nodes = [];
  let slot = gap / 2;
  for (const v of vendors) {
    for (const t of v.list) {
      const angle = -Math.PI / 2 + (slot + 0.5) * step;
      slot += 1;
      const share = t.tokens_mtd ? Math.sqrt(t.tokens_mtd / maxTokens) : 0;
      // More use this month: closer to the center. Nothing reported: out at the edge.
      const dist = t.tokens_mtd ? 170 + 190 * (1 - share) : 390;
      const engineId = engineIdOf(t);
      const eng = engines.get(engineId);
      const lim = t.limits ? Math.max(t.limits.primary?.used_percent ?? -1, t.limits.secondary?.used_percent ?? -1) : -1;
      nodes.push({
        key: `t${t.id}`,
        tool: t,
        name: t.kind === 'builtin' ? 'Claude API' : t.name,
        vendor: v.vendor,
        hue: h.hueOf(t.kind === 'builtin' ? 'Anthropic' : t.vendor),
        engineId,
        engine: eng ?? null,
        status: h.toolStatus(t),
        tokens: t.tokens_mtd ?? null,
        tokensToday: t.tokens_today ?? null,
        routed: routed.get(engineId) ?? 0,
        routedW: routed.get(engineId) ? Math.log1p(routed.get(engineId)) / Math.log1p(maxRouted) : 0,
        perf: perf.get(engineId) ?? null,
        running: (running.get(engineId) ?? 0) + (t.sessions_running ?? 0),
        limitPct: lim >= 0 ? lim : null,
        attention: ['error', 'signin', 'missing'].includes(t.status),
        x: r1(Math.cos(angle) * dist),
        y: r1(Math.sin(angle) * dist),
        r: r1(19 + 15 * share),
        angle,
      });
    }
    slot += gap;
  }

  const byEngine = new Map(nodes.map((n) => [n.engineId, n]));
  const team = teamHandoffs(data).filter((p) => byEngine.has(p.a) && byEngine.has(p.b)).map((p) => ({ ...p, from: byEngine.get(p.a), to: byEngine.get(p.b) }));

  const regions = vendors.map((v) => {
    const ns = nodes.filter((n) => n.vendor === v.vendor).sort((a, b) => a.angle - b.angle);
    return { vendor: v.vendor, hue: ns[0].hue, keys: ns.map((n) => n.key), count: ns.length };
  });

  const totals = {
    tools: nodes.length,
    running: nodes.reduce((s, n) => s + n.running, 0),
    routed: stats?.asks?.total ?? null,
    attention: nodes.filter((n) => n.attention).length,
  };
  return { nodes, team, regions, totals };
}

// ── Layout: the model fitted to the pane ─────────────────────────────────────────────────────────────────────────
const RINGS = [{ r: 170, label: 'Busiest' }, { r: 270 }, { r: 390, label: 'Quiet' }];
let ruler = null;
/** Width of a line of text in the interface face, with a little slack for hinting. */
function textWidth(text, size, weight) {
  ruler ??= document.createElement('canvas').getContext('2d');
  ruler.font = `${weight} ${size}px ${getComputedStyle(document.body).fontFamily}`;
  return ruler.measureText(text).width * 1.02 + 2;
}
const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const outside = (a, p) => Math.max(0, p.x0 - a.x0) + Math.max(0, a.x1 - p.x1) + Math.max(0, p.y0 - a.y0) + Math.max(0, a.y1 - p.y1);
const boxAt = (x, y, w, hh, anchor) => {
  const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
  return { x0, x1: x0 + w, y0: y, y1: y + hh, tx: x, anchor };
};
/** Where a name may go around a mark: below first, then beside it, then above. */
function spots(x, y, r, w, hh, gap) {
  return [
    { ...boxAt(x, y + r + gap, w, hh, 'middle'), cost: 0 },
    { ...boxAt(x + r + gap + 6, y - hh / 2, w, hh, 'start'), cost: 60 },
    { ...boxAt(x - r - gap - 6, y - hh / 2, w, hh, 'end'), cost: 60 },
    { ...boxAt(x, y - r - gap - hh, w, hh, 'middle'), cost: 90 },
  ];
}

/** One arrangement: places at the given stretch, centered in the free area, with every name in its best spot. */
function arrange(m, sx, sy, frame, sizes, polish, atMost = Infinity) {
  const { u, sub } = sizes;
  const land = LAND * u;
  const nodes = m.nodes.map((n) => ({ ...n, x: r1(n.x * sx), y: r1(n.y * sy), r: r1((19 + (n.r - 19) * 0.6) * u) }));
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const lineH = sub ? 30 : 16;
  const hub = { key: 'hub', x: 0, y: 0, r: HUB_R * u * 0.85 };

  const ext = { x0: -60, x1: 60, y0: -hub.r - 8, y1: hub.r + 40 };
  for (const n of nodes) {
    ext.x0 = Math.min(ext.x0, n.x - Math.max(n.r + land, sizes.w.get(n.key) / 2));
    ext.x1 = Math.max(ext.x1, n.x + Math.max(n.r + land, sizes.w.get(n.key) / 2));
    ext.y0 = Math.min(ext.y0, n.y - n.r - land - 20);
    ext.y1 = Math.max(ext.y1, n.y + n.r + Math.max(land, 12 + lineH));
  }
  // The view: content centered in the part of the pane no toolbar covers, at 1:1.
  const ox = (frame.free.x0 + frame.free.x1 - ext.x0 - ext.x1) / 2;
  const oy = (frame.free.y0 + frame.free.y1 - ext.y0 - ext.y1) / 2;
  const shift = (b) => ({ x0: b.x0 - ox, x1: b.x1 - ox, y0: b.y0 - oy, y1: b.y1 - oy });
  const pane = shift(frame.free);
  const blocked = frame.blocked.map(shift);

  const marks = [hub, ...nodes].map((n) => ({ key: n.key, x0: n.x - n.r - 8, x1: n.x + n.r + 8, y0: n.y - n.r - (n.attention ? 16 : 8), y1: n.y + n.r + 8 }));
  let cost = 0;
  for (const mk of marks) {
    cost += 60 * outside(mk, pane);
    for (const b of blocked) cost += 4 * overlap(mk, b);
  }
  for (let i = 0; i < nodes.length; i++) {
    for (let j = -1; j < i; j++) {
      const a = nodes[i];
      const b = j < 0 ? hub : nodes[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const room = a.r + b.r + (b.vendor && b.vendor !== a.vendor ? 2 * land + 4 : b === hub ? land + 14 : 28);
      if (d < room) cost += 40 * (room - d);
    }
  }

  if (cost >= atMost) return null; // already worse than the best so far

  // Names: each takes the spot that covers the least, looking again once the others have settled.
  const items = [{ key: 'hub', own: 'hub', spots: spots(0, 0, hub.r, sizes.w.get('hub'), lineH, 12) }];
  for (const n of nodes) items.push({ key: n.key, own: n.key, spots: spots(n.x, n.y, n.r, sizes.w.get(n.key), lineH, 9) });
  for (const g of m.regions) {
    const w = sizes.w.get(`c:${g.vendor}`);
    const ns = g.keys.map((k) => byKey.get(k)).sort((a, b) => a.y - b.y);
    items.push({ key: `c:${g.vendor}`, spots: ns.flatMap((n, i) => [
      { ...boxAt(n.x, n.y - n.r - land - 20, w, 16, 'middle'), cost: 20 * i },
      { ...boxAt(n.x, n.y + n.r + land + 6, w, 16, 'middle'), cost: 110 + 20 * i },
      { ...boxAt(n.x + n.r + land + 6, n.y - 8, w, 16, 'start'), cost: 110 + 20 * i },
      { ...boxAt(n.x - n.r - land - 6, n.y - 8, w, 16, 'end'), cost: 110 + 20 * i },
    ]) });
  }
  if (polish) {
    for (const ring of RINGS.filter((x) => x.label)) {
      items.push({ key: `r:${ring.label}`, optional: true, spots: [0.25, 0.75, 0, 0.5, 0.12, 0.38, 0.62, 0.88].map((a) => ({
        ...boxAt(Math.cos(a * 2 * Math.PI) * ring.r * sx, Math.sin(a * 2 * Math.PI) * ring.r * sy - 8, sizes.w.get(`r:${ring.label}`), 16, 'middle'), cost: 0,
      })) });
    }
  }
  const roads = polish ? nodes.flatMap((n) => {
    const [cx, cy] = roadBend(n);
    return Array.from({ length: 29 }, (_, i) => (i + 1) / 30).map((t) => ({ to: n.key, x: 2 * t * (1 - t) * cx + t * t * n.x, y: 2 * t * (1 - t) * cy + t * t * n.y }));
  }) : [];
  const fixed = new Map();
  const base = (it, b) => {
    let c = b.cost + 25 * outside(b, pane);
    for (const mk of marks) if (mk.key !== it.own) c += 3 * overlap(b, mk);
    for (const o of blocked) c += 4 * overlap(b, o);
    if (it.optional) for (const n of nodes) c += overlap(b, { x0: n.x - n.r - land, x1: n.x + n.r + land, y0: n.y - n.r - land, y1: n.y + n.r + land });
    for (const p of roads) if (p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1) c += 30;
    return c;
  };
  for (const it of items) {
    fixed.set(it, it.spots.map((b) => base(it, b)));
    it.at = 0;
  }
  const against = (it, b) => items.reduce((c, o) => (o === it || o.off ? c : c + 3 * overlap(b, o.spots[o.at])), 0);
  for (let pass = 0; pass < (polish ? 4 : 2); pass++) {
    for (const it of items) {
      let best = Infinity;
      it.spots.forEach((b, i) => {
        const c = fixed.get(it)[i] + against(it, b);
        if (c < best) [best, it.at] = [c, i];
      });
    }
  }
  const labels = new Map();
  for (const it of items) {
    const b = it.spots[it.at];
    const c = fixed.get(it)[it.at] + against(it, b);
    if (it.optional) {
      it.off = c > 60;
      if (it.off) continue;
    } else cost += c;
    labels.set(it.key, b);
  }
  return { sx, sy, u, sub, cost, nodes, byKey, hub, land, labels, ext, ox, oy };
}

/**
 * Fits the model to the pane: how far it's stretched each way, and where each name goes. Distances keep their meaning
 * (the rings stretch with them), while marks and names keep a readable size. With more places than the pane has room
 * for, it lays them out on a larger sheet that the default view then shows zoomed out.
 */
function layoutMap(m, frame, h, prev) {
  const narrow = frame.w < NARROW;
  const u = narrow ? 0.85 : 1;
  const widths = (sub) => {
    const w = new Map([['hub', Math.max(textWidth('Command center', 13, 600), sub ? textWidth('You are here', 11.5, 400) : 0)]]);
    for (const n of m.nodes) w.set(n.key, Math.max(textWidth(n.name, 12.5, 600), sub ? textWidth(subText(n, h) + (n.running ? ` · ${n.running} running` : ''), 11.5, 400) : 0));
    for (const g of m.regions) w.set(`c:${g.vendor}`, textWidth(g.vendor, 12, 600));
    for (const r of RINGS) if (r.label) w.set(`r:${r.label}`, textWidth(r.label, 11.5, 500));
    return w;
  };
  const tries = [[1, true], [1, false], [1.2, false], [1.5, false], [1.9, false], [2.4, false]].filter(([, sub]) => !(narrow && sub));
  const limit = 160 * (m.nodes.length + 1);
  const sheet = (mult) => {
    const grow = (b) => ({ x0: b.x0 * mult, x1: b.x1 * mult, y0: b.y0 * mult, y1: b.y1 * mult });
    return { free: grow(frame.free), blocked: frame.blocked.map(grow) };
  };
  let best = null;
  // The same places in the same pane keep their arrangement, so a refresh doesn't shuffle the map.
  if (prev) best = { ...arrange(m, prev.sx, prev.sy, sheet(prev.mult), { u, sub: prev.sub, w: widths(prev.sub) }, true), mult: prev.mult };
  if (!best || best.cost > limit) {
    best = null;
    for (const [mult, sub] of tries) {
      const f = sheet(mult);
      const sizes = { u, sub, w: widths(sub) };
      const fw = f.free.x1 - f.free.x0;
      const fh = f.free.y1 - f.free.y0;
      let pick = null;
      for (let i = 0; i < 11; i++) {
        for (let j = 0; j < 11; j++) {
          const sx = (fw / 780) * (0.5 + 0.055 * i);
          const sy = (fh / 780) * (0.5 + 0.055 * j);
          if (sx / sy > 2.4 || sy / sx > 2) continue;
          const gain = 260 * (sx + sy);
          const a = arrange(m, sx, sy, f, sizes, false, pick ? pick.score + gain : Infinity);
          const score = a ? a.cost - gain : Infinity;
          if (!pick || score < pick.score) pick = { score, sx, sy };
        }
      }
      if (!pick) continue;
      const a = { ...arrange(m, pick.sx, pick.sy, f, sizes, true), mult };
      if (!best || a.cost < best.cost) best = a;
      if (a.cost <= limit) break;
    }
  }
  best ??= { ...arrange(m, frame.w / 1100, frame.h / 1100, sheet(1), { u, sub: false, w: widths(false) }, true), mult: 1 };
  best.regions = m.regions.map((g) => {
    const ns = g.keys.map((k) => best.byKey.get(k));
    return {
      ...g,
      land: ns.map((n) => ({ x: n.x, y: n.y, r: r1(n.r + best.land) })),
      bridges: ns.slice(1).map((n, i) => ({ x1: ns[i].x, y1: ns[i].y, x2: n.x, y2: n.y })),
    };
  });
  best.team = m.team.map((t) => ({ ...t, from: best.byKey.get(t.from.key), to: best.byKey.get(t.to.key) }));
  return best;
}

/** The quiet second line under a name. The status is only spelled out when it isn't simply fine. */
const subText = (n, h) => [n.tokens != null ? `${h.fmtNum(n.tokens)} tokens` : null, n.tokens != null && n.status.dot === 'ok' ? null : n.status.label].filter(Boolean).join(' · ');

// ── Drawing ──────────────────────────────────────────────────────────────────────────────────────────────────────
const roadBend = (n) => [r1(n.x / 2 - n.y * 0.14), r1(n.y / 2 + n.x * 0.14)];
const roadPath = (n) => `M0 0 Q${roadBend(n).join(' ')} ${n.x} ${n.y}`;
function arcPath(a, b) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const len = Math.hypot(mx, my);
  const [cx, cy] = len > 30 ? [mx * 1.45, my * 1.45] : [mx - (b.y - a.y) * 0.35, my + (b.x - a.x) * 0.35];
  return `M${a.x} ${a.y} Q${r1(cx)} ${r1(cy)} ${b.x} ${b.y}`;
}
const nested = (icon, size) => icon.replace('<svg ', `<svg x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" `);

/** A company's land: a soft disc around each of its places, joined by wide bridges, drawn as one shape. */
function landShapes(g, grow, land) {
  return `${g.land.map((c) => `<circle cx="${c.x}" cy="${c.y}" r="${r1(c.r + grow)}"/>`).join('')}${g.bridges.map((b) => `<line x1="${b.x1}" y1="${b.y1}" x2="${b.x2}" y2="${b.y2}" stroke-width="${r1(2 * (land + grow))}"/>`).join('')}`;
}

function worldSvg(m, geo, layers, sel, h) {
  const { esc } = h;
  const parts = [];
  const label = (key, inner) => {
    const b = geo.labels.get(key);
    return b ? `<g class="map-name" text-anchor="${b.anchor}" transform="translate(${r1(b.tx)} ${r1(b.y0)})">${inner}</g>` : '';
  };
  parts.push(`<g class="map-rings" aria-hidden="true">${RINGS.map((R) => `<ellipse rx="${r1(R.r * geo.sx)}" ry="${r1(R.r * geo.sy)}"/>`).join('')}</g>`);
  if (layers.regions) {
    // The edge is the same shape drawn 1 larger underneath, so the land keeps one clean outline where discs overlap.
    parts.push(`<g class="map-regions">${geo.regions.map((g) => `<g style="--h: var(--hue-${g.hue})">
      <g class="map-land-edge">${landShapes(g, 1, geo.land)}</g><g class="map-land">${landShapes(g, 0, geo.land)}</g></g>`).join('')}</g>`);
  }
  if (layers.routes) {
    // Each road takes its company's color; wider means more requests went there. A road nothing took is dotted.
    parts.push(`<g class="map-roads">${geo.nodes.map((n) => {
      const w = r1(1.25 + 2.75 * n.routedW);
      return `<path class="map-road-casing" d="${roadPath(n)}" stroke-width="${r1(w + 2)}"/><path class="map-road ${n.routed ? '' : 'unused'}" d="${roadPath(n)}" stroke-width="${w}" style="--h: var(--hue-${n.hue})"/>`;
    }).join('')}</g>`);
  }
  if (layers.team && m.team.length) {
    const max = Math.max(...m.team.map((t) => t.count));
    parts.push(`<g class="map-team">${geo.team.map((t) => `<path class="map-handoff" d="${arcPath(t.from, t.to)}" stroke-width="${r1(1 + 1.5 * (t.count / max))}"><title>${esc(`${t.from.name} and ${t.to.name} handed work to each other ${t.count} time${t.count === 1 ? '' : 's'} in AI team tasks`)}</title></path>`).join('')}</g>`);
  }
  if (layers.live) {
    parts.push(`<g class="map-traffic-layer">${geo.nodes.filter((n) => n.running).map((n) => `<path class="map-traffic" d="${roadPath(n)}"/>`).join('')}</g>`);
  }

  parts.push(`<g aria-hidden="true">${RINGS.map((R) => (R.label ? label(`r:${R.label}`, `<text class="map-ring-label" y="12">${R.label}</text>`) : '')).join('')}${layers.regions ? geo.regions.map((g) => label(`c:${g.vendor}`, `<text class="map-region-label" y="12" style="--h: var(--hue-${g.hue})">${esc(g.vendor)}</text>`)).join('') : ''}</g>`);

  // The center: you and your command center.
  parts.push(`<g class="map-node map-hub ${sel === 'hub' ? 'sel' : ''}" data-key="hub" tabindex="0" role="button" aria-label="${esc(`Your command center: ${m.totals.tools} AI tools${m.totals.running ? `, ${m.totals.running} running now` : ''}`)}">
    <circle class="map-node-halo" r="${r1(geo.hub.r + 9)}"/><circle class="map-hub-ring" r="${r1(geo.hub.r + 5)}"/><circle class="map-hub-body" r="${r1(geo.hub.r)}"/>
    <g class="map-hub-icon">${nested(h.ICON.brand ?? h.ICON.spark, 24)}</g>
    ${label('hub', `<text class="map-node-name" y="12">Command center</text>${geo.sub ? '<text class="map-node-sub" y="27">You are here</text>' : ''}`)}</g>`);

  for (const n of geo.nodes) {
    const says = `${n.name}, ${n.vendor}. ${n.status.label}.${n.tokens != null ? ` ${h.fmtNum(n.tokens)} tokens this month.` : ' No usage reported this month.'}${n.running ? ` ${n.running} running now.` : ''}${n.limitPct != null ? ` ${Math.round(n.limitPct)}% of its plan limit used.` : ''}`;
    const at = geo.labels.get(n.key);
    const C = 2 * Math.PI * (n.r + 5);
    const limCls = n.limitPct >= 90 ? 'err' : n.limitPct >= 70 ? 'warn' : 'ok';
    parts.push(`<g class="map-node st-${n.status.dot} ${sel === n.key ? 'sel' : ''} ${n.running ? 'busy' : ''}" data-key="${n.key}" transform="translate(${n.x} ${n.y})" tabindex="0" role="button" aria-label="${esc(says)}" style="--h: var(--hue-${n.hue})">
      <circle class="map-node-halo" r="${r1(n.r + 10)}"/>
      ${layers.limits && n.limitPct != null ? `<circle class="map-limit-track" r="${r1(n.r + 5)}"/><circle class="map-limit ${limCls}" r="${r1(n.r + 5)}" stroke-dasharray="${r1((C * Math.min(100, n.limitPct)) / 100)} ${r1(C)}" transform="rotate(-90)"/>` : ''}
      <circle class="map-node-body" r="${n.r}"/>
      <text class="map-node-mono" dy="0.36em" text-anchor="middle">${esc(h.mono(n.tool))}</text>
      <g class="map-name" text-anchor="${at.anchor}" transform="translate(${r1(at.tx - n.x)} ${r1(at.y0 - n.y)})"><text class="map-node-name" y="12">${esc(n.name)}</text>${geo.sub ? `
      <text class="map-node-sub" y="27">${esc(subText(n, h))}${n.running && layers.live ? `<tspan class="map-live"> · ${n.running} running</tspan>` : ''}</text>` : ''}</g>
      ${n.attention ? `<g class="map-pin" transform="translate(${r1(n.r * 0.72)} ${r1(-n.r * 0.95)})"><path d="M0 4 C-7 -3 -7 -14 0 -14 C7 -14 7 -3 0 4Z"/><text y="-5.5" text-anchor="middle">!</text></g>` : ''}
    </g>`);
  }
  return parts.join('');
}

function cardHtml(m, key, h, data) {
  const { esc } = h;
  const stat = (label, value, sub = '') => `<div class="map-stat"><span>${esc(label)}</span><b>${value == null ? '<span class="faint">Not reported</span>' : esc(value)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
  if (key === 'hub') {
    const next = (data.automations ?? []).filter((a) => a.enabled && a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at))[0];
    return `<div class="map-card-head"><span class="logo sm hue-brand">${h.ICON.brand}</span><div class="min0"><b>Command center</b><span class="faint small block">You are here</span></div>
        <button class="btn icon-btn ghost" data-map="close" aria-label="Close">${h.ICON.close}</button></div>
      <div class="map-stats">
        ${stat('AI tools on the map', String(m.totals.tools))}
        ${stat('Running now', String(m.totals.running))}
        ${stat('Requests routed', m.totals.routed == null ? null : String(m.totals.routed), 'Last 30 days')}
        ${stat('Need attention', String(m.totals.attention))}
      </div>
      ${next ? `<p class="small">Next automation: <b>${esc(next.name)}</b> ${esc(h.rel(next.next_run_at))}.</p>` : ''}
      <p class="fine">Every request starts here and takes a route to the AI best suited to it. Routes get wider the more requests take them.</p>
      <div class="form-actions"><a class="btn small" href="#stats">${h.ICON.pulse}Statistics</a><a class="btn small" href="#tasks">${h.ICON.tasks}Tasks</a></div>`;
  }
  const n = m.nodes.find((x) => x.key === key);
  if (!n) return '';
  const t = n.tool;
  const p = n.perf;
  return `<div class="map-card-head">${h.logo(t, 'sm')}<div class="min0"><b>${esc(n.name)}</b><span class="faint small block">${esc(n.vendor)} · ${esc(h.accountLine(t) ?? h.kindLabel(t))}</span></div>
      <button class="btn icon-btn ghost" data-map="close" aria-label="Close">${h.ICON.close}</button></div>
    <div class="pill-row"><span class="pill ${n.status.cls}">${esc(n.status.label)}</span>${n.running ? `<span class="pill s-running">${n.running} running now</span>` : ''}</div>
    ${t.last_error ? `<div class="callout err small">${esc(t.last_error)}</div>` : ''}
    <div class="map-stats">
      ${stat('Tokens this month', n.tokens == null ? null : h.fmtNum(n.tokens))}
      ${stat('Tokens today', n.tokensToday == null ? null : h.fmtNum(n.tokensToday))}
      ${stat('Requests routed here', String(n.routed), 'Last 30 days')}
      ${stat('Finished well', p ? `${Math.round(p.success_pct)}%` : null, p ? `${p.runs} run${p.runs === 1 ? '' : 's'} here` : 'No runs here yet')}
    </div>
    ${t.limits ? `<div class="map-limits">${h.limitMeters(t)}</div>` : ''}
    <p class="fine">${n.tokens != null ? 'Closer to the center means more use this month.' : 'Out at the edge: no usage reported this month.'}</p>
    <div class="form-actions"><a class="btn small" href="#tool-${t.id}">${h.ICON.chevron}Open</a>${n.engine?.ready && !data.demo ? `<button class="btn small primary" data-action="map-chat" data-engine="${esc(n.engineId)}">${h.ICON.chat}Chat with it</button>` : ''}</div>`;
}

/** The same places as a table, for screen readers and anyone who prefers a list. */
export function mapListHtml(m, h) {
  const { esc } = h;
  if (!m.nodes.length) return '';
  return `<div class="table-wrap"><table class="map-table"><thead><tr><th>Place</th><th>Company</th><th>Status</th><th class="num">Tokens this month</th><th class="num">Requests routed (30 days)</th><th class="num">Running now</th><th class="num">Plan limit used</th></tr></thead><tbody>
    ${m.nodes.map((n) => `<tr><td><a href="#tool-${n.tool.id}">${esc(n.name)}</a></td><td>${esc(n.vendor)}</td><td>${esc(n.status.label)}</td><td class="num">${n.tokens == null ? '<span class="faint">Not reported</span>' : esc(h.fmtNum(n.tokens))}</td><td class="num">${n.routed}</td><td class="num">${n.running}</td><td class="num">${n.limitPct == null ? '<span class="faint">Not reported</span>' : `${Math.round(n.limitPct)}%`}</td></tr>`).join('')}
  </tbody></table></div>`;
}

// ── The interactive map ──────────────────────────────────────────────────────────────────────────────────────────
/**
 * Mounts the map into `el`. `state` ({ view, sel, layers }) lives with the caller, so the map keeps its place across
 * refreshes. Returns { update(data, stats), destroy() }.
 */
export function mountMap(el, { data, stats, state, h }) {
  const { esc, ICON } = h;
  state.layers ??= { routes: true, live: true, team: true, limits: true, regions: true };
  let model = buildMapModel(data, stats, h);
  let curData = data;
  let W = el.clientWidth || 800;
  let H = el.clientHeight || 560;

  el.innerHTML = `
    <svg class="map-svg" id="map-svg" role="group" aria-label="Map of your AI tools. Drag to move, scroll to zoom." xmlns="http://www.w3.org/2000/svg"><g id="map-world"></g></svg>
    <div class="map-top">
      <div class="map-search" role="search"><span aria-hidden="true">${ICON.search ?? ICON.map}</span><input id="map-q" type="search" placeholder="Search the map" autocomplete="off" aria-label="Search the map for a tool" aria-controls="map-results"><div class="map-results" id="map-results" role="listbox" hidden></div></div>
      <div class="map-layer-box">
        <button type="button" class="map-layer-btn" data-map="layers" aria-expanded="false" aria-controls="map-layers"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M8 2 14 5.2 8 8.4 2 5.2zM2.4 8.4 8 11.4l5.6-3M2.4 11 8 14l5.6-3"/></svg>Layers</button>
        <div class="map-layers" id="map-layers" role="group" aria-label="Map layers">${Object.entries(MAP_LAYERS).map(([k, v]) => `<button type="button" class="map-chip" data-map="layer" data-layer="${k}" aria-pressed="${Boolean(state.layers[k])}"><span class="lk lk-${k}" aria-hidden="true"></span><span class="map-chip-name">${esc(v)}</span></button>`).join('')}</div>
      </div>
    </div>
    <div class="map-controls" role="group" aria-label="Zoom">
      <button type="button" class="map-ctl" data-map="zoom-in" aria-label="Zoom in" title="Zoom in (+)">${ICON.plus}</button>
      <span class="map-zoom-level" id="map-zoom" aria-live="polite"></span>
      <button type="button" class="map-ctl" data-map="zoom-out" aria-label="Zoom out" title="Zoom out (−)"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 8h10"/></svg></button>
      <button type="button" class="map-ctl" data-map="fit" aria-label="Show the whole map" title="Show the whole map (0)"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg></button>
    </div>
    <div class="map-mini" aria-hidden="true" hidden><svg id="map-mini"></svg></div>
    <details class="map-legend" ${state.legend === false ? '' : 'open'}><summary>Legend</summary>
      <ul>
        <li><span class="lg lg-road"></span>Route, in its company’s color: wider means more requests went there (30 days)</li>
        <li><span class="lg lg-unused"></span>Dotted route: nothing sent there yet</li>
        <li><span class="lg lg-traffic"></span>Green dashes: work running there now</li>
        <li><span class="lg lg-handoff"></span>Arc: AIs handing work to each other in AI team tasks</li>
        <li><span class="lg lg-limit"></span>Ring: share of the plan limit used</li>
        <li><span class="lg lg-near"></span>Nearer the center: more use this month</li>
        <li><span class="lg lg-pin"></span>Pin: needs your attention</li>
        <li class="lg-hint">Drag to move, scroll or pinch to zoom, 0 shows everything</li>
      </ul></details>
    <aside class="map-card" id="map-card" aria-live="polite" hidden></aside>
    <div class="map-empty"><span class="map-empty-mark" aria-hidden="true">${ICON.brand}</span><b>Your map is empty</b><p>Connect an AI tool and it appears here as a place.</p><button class="btn primary" data-action="add-tool">${ICON.plus}Connect a tool</button></div>`;

  const svg = el.querySelector('#map-svg');
  const world = el.querySelector('#map-world');
  const mini = el.querySelector('#map-mini');
  const card = el.querySelector('#map-card');
  const zoomLabel = el.querySelector('#map-zoom');

  // What the floating controls leave free. Only what's always there counts: an open list or card may cover the map.
  function frame() {
    const box = el.getBoundingClientRect();
    const rect = (node) => {
      const r = node.getBoundingClientRect();
      return { x0: r.left - box.left - 6, x1: r.right - box.left + 6, y0: r.top - box.top - 6, y1: r.bottom - box.top + 6 };
    };
    return {
      w: W, h: H,
      free: { x0: 14, x1: W - 14, y0: 14 + 36 + 8, y1: H - 14 },
      blocked: [rect(el.querySelector('.map-controls')), { x0: 8, x1: 124, y0: H - 56, y1: H }],
    };
  }

  // Where everything is drawn. state.auto means the view still shows the whole map, so it follows the window's size.
  let geo = null;
  function relayout() {
    el.classList.toggle('narrow', W < NARROW);
    el.classList.toggle('empty', !model.nodes.length);
    const old = state.geo;
    const places = `${W}x${H}|${model.nodes.map((n) => `${n.key}:${n.name}`).join('|')}`;
    geo = layoutMap(model, frame(), h, old?.places === places ? old : null);
    state.geo = { sx: geo.sx, sy: geo.sy, sub: geo.sub, mult: geo.mult, places, W, H };
    if (!state.view || state.auto !== false || !old) {
      state.auto = true;
      state.view = fitView();
    } else {
      // Keep the same place in the middle.
      const { k, x, y } = state.view;
      state.view = { k, x: W / 2 - ((old.W / 2 - x) / old.sx) * geo.sx, y: H / 2 - ((old.H / 2 - y) / old.sy) * geo.sy };
    }
  }
  function fitView() {
    return { k: 1 / geo.mult, x: geo.ox / geo.mult, y: geo.oy / geo.mult };
  }
  /** Everything drawn, in map coordinates. */
  function bounds() {
    const all = [geo.ext, ...geo.labels.values()];
    return { x0: Math.min(...all.map((b) => b.x0)), x1: Math.max(...all.map((b) => b.x1)), y0: Math.min(...all.map((b) => b.y0)), y1: Math.max(...all.map((b) => b.y1)) };
  }

  function applyView() {
    const v = state.view;
    world.setAttribute('transform', `translate(${r1(v.x)} ${r1(v.y)}) scale(${v.k.toFixed(3)})`);
    zoomLabel.textContent = `${Math.round(v.k * 100)}%`;
    el.classList.toggle('far', v.k < 0.7);
    drawMiniView();
  }

  function drawWorld() {
    world.innerHTML = worldSvg(model, geo, state.layers, state.sel, h);
    drawMini();
    applyView();
  }

  let miniB = null;
  function drawMini() {
    const b = bounds();
    const pad = 24;
    miniB = { x: b.x0 - pad, y: b.y0 - pad, w: b.x1 - b.x0 + 2 * pad, h: b.y1 - b.y0 + 2 * pad };
    mini.setAttribute('viewBox', `${r1(miniB.x)} ${r1(miniB.y)} ${r1(miniB.w)} ${r1(miniB.h)}`);
    mini.innerHTML = `${geo.regions.map((g) => `<g class="mm-region" style="--h: var(--hue-${g.hue})">${landShapes(g, 0, geo.land)}</g>`).join('')}
      ${geo.nodes.map((n) => `<path class="mm-road" d="${roadPath(n)}" style="--h: var(--hue-${n.hue})"/>`).join('')}
      <circle class="mm-hub" r="${r1(geo.hub.r)}"/>${geo.nodes.map((n) => `<circle class="mm-node st-${n.status.dot}" cx="${n.x}" cy="${n.y}" r="${Math.max(14, n.r)}"/>`).join('')}
      <rect class="mm-view" id="mm-view"/>`;
  }
  function drawMiniView() {
    const r = mini.querySelector('#mm-view');
    if (!r) return;
    const v = state.view;
    const seen = { x0: -v.x / v.k, x1: (W - v.x) / v.k, y0: -v.y / v.k, y1: (H - v.y) / v.k };
    // With the whole map in view, a smaller copy of it says nothing.
    const b = bounds();
    mini.parentElement.hidden = state.auto || (b.x0 >= seen.x0 - 4 && b.x1 <= seen.x1 + 4 && b.y0 >= seen.y0 - 4 && b.y1 <= seen.y1 + 4);
    // Kept inside the minimap, so its outline always closes.
    const x0 = clamp(seen.x0, miniB.x + 3, miniB.x + miniB.w - 3);
    const x1 = clamp(seen.x1, x0, miniB.x + miniB.w - 3);
    const y0 = clamp(seen.y0, miniB.y + 3, miniB.y + miniB.h - 3);
    const y1 = clamp(seen.y1, y0, miniB.y + miniB.h - 3);
    r.setAttribute('x', r1(x0));
    r.setAttribute('y', r1(y0));
    r.setAttribute('width', r1(x1 - x0));
    r.setAttribute('height', r1(y1 - y0));
  }

  function showCard() {
    if (!state.sel || (state.sel !== 'hub' && !model.nodes.some((n) => n.key === state.sel))) {
      state.sel = null;
      card.hidden = true;
      el.classList.remove('has-card');
      card.innerHTML = '';
      return;
    }
    card.innerHTML = cardHtml(model, state.sel, h, curData);
    card.hidden = false;
    el.classList.add('has-card');
  }
  function select(key, { fly = false } = {}) {
    state.sel = key;
    for (const g of world.querySelectorAll('.map-node')) g.classList.toggle('sel', g.dataset.key === key);
    showCard();
    const n = key === 'hub' ? { x: 0, y: 0 } : geo.byKey.get(key);
    if (!n) return;
    // A place its own card would cover moves out from under it.
    const under = W >= NARROW && state.view.x + n.x * state.view.k > card.offsetLeft - 70;
    if (fly || under) {
      state.auto = false;
      flyTo(n.x, n.y, fly ? Math.max(state.view.k, 1) : state.view.k);
    }
  }

  let anim = 0;
  function flyTo(x, y, k = state.view.k) {
    // Leave room for the place card on the right when it's open.
    const offset = card.hidden || W < NARROW ? 0 : 170;
    flyToView({ k, x: W / 2 - offset - x * k, y: H / 2 - y * k });
  }
  function flyToView(target) {
    cancelAnimationFrame(anim);
    if (reducedMotion()) {
      state.view = target;
      return applyView();
    }
    const from = { ...state.view };
    const t0 = performance.now();
    const stepF = (now) => {
      const p = Math.min(1, (now - t0) / 320);
      const e = 1 - (1 - p) ** 3;
      state.view = { k: from.k + (target.k - from.k) * e, x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e };
      applyView();
      if (p < 1) anim = requestAnimationFrame(stepF);
    };
    anim = requestAnimationFrame(stepF);
  }
  function zoomAt(px, py, factor) {
    state.auto = false;
    const v = state.view;
    const k = clamp(v.k * factor, MIN_K, MAX_K);
    state.view = { k, x: px - (px - v.x) * (k / v.k), y: py - (py - v.y) * (k / v.k) };
    applyView();
  }
  const pan = (dx, dy) => {
    state.auto = false;
    state.view = { ...state.view, x: state.view.x + dx, y: state.view.y + dy };
    applyView();
  };

  // Dragging to move, with a click on a place selecting it. Two fingers pinch to zoom.
  const pointers = new Map();
  let drag = null;
  let pinch = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    svg.setPointerCapture(e.pointerId);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: state.view.k };
      drag = null;
      return;
    }
    drag = { x: e.clientX, y: e.clientY, vx: state.view.x, vy: state.view.y, moved: false, key: e.target.closest('.map-node')?.dataset.key ?? null };
  });
  svg.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const rect = svg.getBoundingClientRect();
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt((a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top, (pinch.k * (d / pinch.d)) / state.view.k);
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    state.auto = false;
    el.classList.add('dragging');
    state.view = { ...state.view, x: drag.vx + dx, y: drag.vy + dy };
    applyView();
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (drag && !drag.moved && e.type === 'pointerup') select(drag.key === state.sel ? null : drag.key);
    if (!pointers.size) {
      drag = null;
      el.classList.remove('dragging');
    }
  };
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)));
  }, { passive: false });

  // Keyboard: arrows move, + and − zoom, 0 shows everything, Enter opens a focused place, Escape closes its card.
  el.addEventListener('keydown', (e) => {
    if (e.target.id === 'map-q') {
      if (e.key === 'Enter') {
        e.preventDefault();
        el.querySelector('#map-results [data-key]')?.click();
      } else if (e.key === 'Escape') {
        e.target.value = '';
        search('');
      }
      return;
    }
    if (e.key === 'Escape' && el.classList.contains('layers-open')) {
      e.stopPropagation();
      openLayers(false);
      return layersBtn.focus();
    }
    if (e.target.closest('.map-card, .map-legend, .map-top, .map-controls') && !['Escape'].includes(e.key)) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return; // the window's own keys, such as Alt+Left to go back
    const node = e.target.closest?.('.map-node');
    if (node && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      return select(node.dataset.key, { fly: true });
    }
    const moves = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
    if (moves[e.key] && !node) {
      e.preventDefault();
      return pan(...moves[e.key]);
    }
    if (e.key === '+' || e.key === '=') return zoomAt(W / 2, H / 2, 1.25);
    if (e.key === '-' || e.key === '_') return zoomAt(W / 2, H / 2, 0.8);
    if (e.key === '0') {
      cancelAnimationFrame(anim);
      state.auto = true;
      state.view = fitView();
      return applyView();
    }
    if (e.key === 'Escape' && state.sel) {
      e.stopPropagation();
      select(null);
    }
  });

  // Map controls (kept apart from the app's own data-action buttons).
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-map]');
    if (!b) return;
    const act = b.dataset.map;
    if (act === 'zoom-in') zoomAt(W / 2, H / 2, 1.3);
    else if (act === 'zoom-out') zoomAt(W / 2, H / 2, 1 / 1.3);
    else if (act === 'fit') {
      flyToView(fitView());
      state.auto = true;
    } else if (act === 'close') select(null);
    else if (act === 'layer') {
      state.layers[b.dataset.layer] = !state.layers[b.dataset.layer];
      b.setAttribute('aria-pressed', String(state.layers[b.dataset.layer]));
      drawWorld();
    } else if (act === 'layers') openLayers(b.getAttribute('aria-expanded') !== 'true');
    else if (act === 'goto') {
      el.querySelector('#map-q').value = '';
      search('');
      select(b.dataset.key, { fly: true });
    }
  });
  // In a narrow window the layers open from one button.
  const layersBtn = el.querySelector('.map-layer-btn');
  function openLayers(open) {
    layersBtn.setAttribute('aria-expanded', String(open));
    el.classList.toggle('layers-open', open);
  }
  el.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.map-layer-box')) openLayers(false);
  });
  el.querySelector('.map-legend').addEventListener('toggle', (e) => {
    state.legend = e.target.open;
    h.remember?.('acc-map-legend', e.target.open ? '1' : '0');
  });

  // Clicking the minimap moves the view there.
  mini.addEventListener('pointerdown', (e) => {
    const rect = mini.getBoundingClientRect();
    const scale = Math.max(miniB.w / rect.width, miniB.h / rect.height);
    const ox = (rect.width * scale - miniB.w) / 2;
    const oy = (rect.height * scale - miniB.h) / 2;
    const wx = miniB.x + (e.clientX - rect.left) * scale - ox;
    const wy = miniB.y + (e.clientY - rect.top) * scale - oy;
    state.auto = false;
    flyTo(wx, wy);
  });

  function search(q) {
    const box = el.querySelector('#map-results');
    const s = q.trim().toLowerCase();
    if (!s) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const hits = [{ key: 'hub', name: 'Command center', vendor: 'You' }, ...model.nodes]
      .filter((n) => `${n.name} ${n.vendor}`.toLowerCase().includes(s))
      .slice(0, 6);
    box.innerHTML = hits.length
      ? hits.map((n) => `<button type="button" role="option" data-map="goto" data-key="${n.key}"><b>${esc(n.name)}</b><span>${esc(n.vendor)}</span></button>`).join('')
      : '<div class="map-noresult">No place by that name. Connect it on the AI Tools page.</div>';
    box.hidden = false;
  }
  el.querySelector('#map-q').addEventListener('input', (e) => search(e.target.value));

  const ro = new ResizeObserver(() => {
    const w = el.clientWidth;
    const hh = el.clientHeight;
    if (!w || !hh || (w === W && hh === H)) return;
    W = w;
    H = hh;
    cancelAnimationFrame(anim);
    relayout();
    drawWorld();
  });
  ro.observe(el);

  relayout();
  drawWorld();
  showCard();

  return {
    model: () => model,
    update(nextData, nextStats) {
      curData = nextData;
      model = buildMapModel(nextData, nextStats, h);
      const focused = document.activeElement?.closest?.('.map-node')?.dataset.key;
      relayout();
      drawWorld();
      showCard();
      if (focused) world.querySelector(`.map-node[data-key="${focused}"]`)?.focus({ preventScroll: true });
    },
    destroy() {
      ro.disconnect();
      cancelAnimationFrame(anim);
    },
  };
}
