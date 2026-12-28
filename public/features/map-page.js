/** The Map page: the map itself (map.js) with what the rest of the page knows. */
import { $ } from '../core/dom.js';
import { esc, fmtNum, rel } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { HUE, logo, MONO, monogram } from '../core/logos.js';
import { readStore, writeStore } from '../core/store.js';
import { mapListHtml, mountMap } from '../map.js';
import { accountLine, KIND_LABEL, limitMeters, toolStatus } from './parts.js';

const MAP_HELPERS = {
  esc,
  ICON,
  fmtNum,
  rel,
  logo,
  limitMeters,
  accountLine,
  toolStatus,
  hueOf: (vendor) => HUE[vendor] ?? 'slate',
  mono: (t) => (t.kind === 'builtin' ? 'An' : MONO[t.adapter] ?? monogram(t.adapter_name ?? t.name)),
  kindLabel: (t) => KIND_LABEL[t.kind] ?? '',
  remember: writeStore,
};

export function createMapPage({ S, api }) {
  S.map = { view: null, sel: null, layers: null, legend: readStore('acc-map-legend') === '1' };
  const mapStats = () => (S.stats && S.stats.demo === S.demo ? S.stats : null);

  function mountTheMap() {
    const el = $('#map');
    if (!el) return;
    // A different data set (demo on or off) starts from a fresh view.
    if (S.map.demo !== S.demo) S.map = { view: null, sel: null, layers: S.map.layers, legend: S.map.legend, demo: S.demo };
    S.mapInst = mountMap(el, { data: S.data, stats: mapStats(), state: S.map, h: MAP_HELPERS });
    mapExtras();
  }

  /** What sits around the map. An empty map has its own Connect button and nothing to list. */
  function mapExtras() {
    const list = $('#map-list');
    if (!list) return;
    const model = S.mapInst.model();
    list.innerHTML = mapListHtml(model, MAP_HELPERS);
    list.parentElement.hidden = !model.nodes.length;
    $('#map-add').hidden = !model.nodes.length;
  }

  function refreshMap() {
    if (!S.mapInst || !$('#map')) return;
    S.mapInst.update(S.data, mapStats());
    mapExtras();
  }

  const views = {
    map() {
      return `<div class="page-head"><div><h2>Map</h2><p>Your AI tools by company, and the routes your requests take.</p></div>
          <div class="form-actions" id="map-add" hidden><button class="btn" data-action="add-tool">${ICON.plus}Connect a tool</button></div></div>
        <div class="map" id="map" tabindex="0" aria-label="AI map. Arrow keys move it, plus and minus zoom, 0 shows everything, Tab moves between places."></div>
        <details class="map-list card" hidden><summary>${ICON.tasks}<span>Every place as a list</span></summary><div id="map-list"></div></details>`;
    },
  };

  const after = {
    map() {
      mountTheMap();
      const fresh = S.stats && S.stats.demo === S.demo && Date.now() - S.statsAt < 60_000;
      if (fresh || S.statsLoading) return;
      S.statsLoading = true;
      api(S.demo ? '/api/demo/stats' : '/api/stats')
        .then((r) => {
          S.stats = { ...r, demo: S.demo };
          S.statsAt = Date.now();
          if (S.page === 'map') refreshMap();
        })
        .catch(() => {
          /* the map still works without routing counts */
        })
        .finally(() => (S.statsLoading = false));
    },
  };

  return { refreshMap, views, after };
}
