'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import maplibregl from 'maplibre-gl';
import { createMap } from '../../lib/createMap';
import 'maplibre-gl/dist/maplibre-gl.css';
import { getCategoryColor, getCategoryEmoji } from '../../lib/categoryColors';
import { thumbImage, hasThumbImage } from '../../lib/images';
import { BASEMAP_STYLE } from '../../lib/basemap';

// Regions carry no category; give each a stable color by cycling the brand palette.
const REGION_PALETTE = ['#ff6b5b', '#12b5a0', '#ffb627', '#7c5cfc', '#f59e0b'];
// Fixed per-region colors: a proper 4-coloring of the region adjacency graph
// so no two regions that share a border get the same tint.
const REGION_COLORS = {
  'salt-lake-wasatch-front': '#7c5cfc',
  'park-city-wasatch-back': '#12b5a0',
  'utah-valley': '#ff6b5b',
  'cache-valley-bear-lake': '#ff6b5b',
  'central-utah': '#ffb627',
  'castle-country-san-rafael-swell': '#7c5cfc',
  'dinosaurland': '#ffb627',
  'moab-canyon-country': '#12b5a0',
  'capitol-reef-country': '#12b5a0',
  'trail-of-the-ancients': '#7c5cfc',
  'bryce-canyon-country': '#ff6b5b',
  'kanab-grand-staircase': '#ffb627',
  'greater-zion': '#7c5cfc',
  'cedar-breaks-brian-head': '#12b5a0',
};
// Stories colored by their type.
const STORY_TYPE_COLOR = { history: '#ffb627', culture: '#7c5cfc', geology: '#12b5a0', nature: '#ff6b5b' };
function storyColor(t) { return STORY_TYPE_COLOR[(t || '').toLowerCase()] || '#7c5cfc'; }
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }
// Distance label: one decimal when close, whole miles when far.
function fmtMiles(d) { if (d == null || isNaN(d)) return '—'; return d < 10 ? Number(d).toFixed(1) : String(Math.round(d)); }

// Monotone-chain convex hull over [lng,lat] points → closed ring, or null if < 3.
function convexHull(points) {
  const pts = points.filter(Boolean).map((p) => [p[0], p[1]]);
  if (pts.length < 3) return null;
  pts.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const ring = lower.slice(0, -1).concat(upper.slice(0, -1));
  if (ring.length < 3) return null;
  ring.push(ring[0]);
  return ring;
}

const fc = (features) => ({ type: 'FeatureCollection', features });

// Zoom at which a place's pin and its name first show, by rank.
const RANK_PIN_ZOOM = { 1: 0, 2: 7, 3: 10 };
const RANK_NAME_ZOOM = { 1: 5, 2: 9, 3: 11 };
// Kinds of place a visitor can narrow the map to (the families of the kinds table).
const FAMILIES = [
  ['parks', 'Parks'], ['nature', 'Nature'], ['scenic', 'Scenic'], ['family', 'Family fun'], ['museums', 'Museums'],
  ['history', 'History'], ['sport', 'Sport'], ['food', 'Food & drink'], ['towns', 'Towns'], ['roadside', 'Roadside'],
  ['lodging', 'Stays'], ['events', 'Events'],
];
const zoomFilter = (prop, fam) => (fam ? ['all', ['<=', ['get', prop], ['zoom']], ['==', ['get', 'fam'], fam]] : ['<=', ['get', prop], ['zoom']]);

export default function MapPage() {
  const mapContainer = useRef(null);
  const mapRef = useRef(null);
  const addedRef = useRef(false);
  const userMarkerRef = useRef(null);
  const autoNearRef = useRef(false);
  const markersLoadedRef = useRef(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [state, setState] = useState({ pois: true, routes: true, regions: false, stories: false, markers: false });
  const [sheet, setSheet] = useState(null); // { kind, ...props }
  const [locating, setLocating] = useState(false);
  const [geoErr, setGeoErr] = useState('');
  const [more, setMore] = useState(0); // places in view whose pins wait for a closer zoom
  const [inView, setInView] = useState(0); // every place in view, shown or not
  const [fam, setFam] = useState(''); // '' = every kind of place
  const famRef = useRef('');
  const countRef = useRef(null);

  // Init map once.
  useEffect(() => {
    if (mapRef.current || !mapContainer.current) return;
    const map = createMap({
      container: mapContainer.current,
      style: BASEMAP_STYLE,
      center: [-111.55, 39.3],
      zoom: 5.7,
      attributionControl: true,
    });
    if (!map) return;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('load', () => setMapLoaded(true));
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; addedRef.current = false; userMarkerRef.current = null; };
  }, []);

  // Load all four overlays from live data. Each overlay is assembled defensively:
  // a failure in one never blanks the others.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // One server-side call assembles all seven overlays. The browser never
        // holds a database credential; this route can only ever return these
        // columns, and the CDN caches it so scale costs nothing.
        const res = await fetch('/api/map-data');
        if (!res.ok) throw new Error('map-data ' + res.status);
        const payload = await res.json();
        if (cancelled) return;

        // Kept in the { data } shape the overlay builders below already expect,
        // so none of the assembly logic had to change.
        const poiR = { data: payload.pois || [] };
        const kindFam = new Map((payload.kinds || []).map((k) => [k.slug, k.family]));
        const routeR = { data: payload.routes || [] };
        const regionR = { data: payload.regions || [] };
        const regionPoiR = { data: payload.regionPois || [] };
        const storyR = { data: payload.stories || [] };
        const storyPoiR = { data: payload.storyPois || [] };

        const pois = poiR.data || [];
        const poiById = new Map(pois.map((p) => [p.id, p]));

        // POIs
        const poiFeatures = pois
          .filter((p) => p.longitude != null && p.latitude != null)
          .map((p) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [p.longitude, p.latitude] },
            properties: { kind: 'poi', slug: p.slug, name: p.name, category: p.category || '', tagline: p.tagline || '', color: getCategoryColor(p.category), thumb: thumbImage(p, 160), rank: p.rank || 3, minz: RANK_PIN_ZOOM[p.rank || 3], lz: RANK_NAME_ZOOM[p.rank || 3], fam: kindFam.get(p.kind) || '', hasThumb: hasThumbImage(p) },
          }));

        // Routes
        const routeFeatures = (routeR.data || [])
          .filter((r) => Array.isArray(r.path_geojson) && r.path_geojson.length > 1)
          .map((r) => ({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: r.path_geojson },
            properties: { kind: 'route', slug: r.slug, name: r.name, miles: r.total_miles != null ? Number(r.total_miles) : null, desc: r.short_description || '' },
          }));

        // Regions → hull of member POIs
        const regionMembers = new Map();
        (regionPoiR.data || []).forEach((rp) => {
          const p = poiById.get(rp.poi_id);
          if (!p || p.longitude == null || p.latitude == null) return;
          if (!regionMembers.has(rp.region_id)) regionMembers.set(rp.region_id, []);
          regionMembers.get(rp.region_id).push([p.longitude, p.latitude]);
        });
        const regionFeatures = [];
        (regionR.data || []).forEach((rg, i) => {
          // Prefer authored bounds (county-dissolved GeoJSON Polygon/MultiPolygon);
          // fall back to a convex hull of member POIs when bounds is null.
          let geometry = null;
          const b = rg.bounds;
          if (b && (b.type === 'Polygon' || b.type === 'MultiPolygon') && Array.isArray(b.coordinates)) {
            geometry = b;
          } else {
            const ring = convexHull(regionMembers.get(rg.id) || []);
            if (ring) geometry = { type: 'Polygon', coordinates: [ring] };
          }
          if (!geometry) return;
          regionFeatures.push({
            type: 'Feature',
            geometry,
            properties: { kind: 'region', slug: rg.slug, name: rg.name, desc: rg.short_description || '', color: REGION_COLORS[rg.slug] || REGION_PALETTE[i % REGION_PALETTE.length], count: (regionMembers.get(rg.id) || []).length },
          });
        });

        // Stories → arcs + ringed anchor points
        const storyMembers = new Map();
        (storyPoiR.data || []).forEach((sp) => {
          const p = poiById.get(sp.poi_id);
          if (!p || p.longitude == null || p.latitude == null) return;
          if (!storyMembers.has(sp.story_id)) storyMembers.set(sp.story_id, []);
          storyMembers.get(sp.story_id).push({ p, ord: sp.sort_order });
        });
        const storyArcFeatures = [];
        const storyPointFeatures = [];
        const storyDetail = {}; // slug -> { connects: [names] }
        (storyR.data || []).forEach((st) => {
          // Order POIs by authored sort_order (narrative sequence); any without
          // an order fall to the end, preserving a stable arc.
          const members = (storyMembers.get(st.id) || [])
            .slice()
            .sort((a, b) => (a.ord == null ? Infinity : a.ord) - (b.ord == null ? Infinity : b.ord))
            .map((x) => x.p);
          const color = storyColor(st.story_type);
          storyDetail[st.slug] = { connects: members.map((m) => m.name) };
          const coords = members.map((m) => [m.longitude, m.latitude]);
          if (coords.length > 1) {
            storyArcFeatures.push({
              type: 'Feature',
              geometry: { type: 'LineString', coordinates: coords },
              properties: { kind: 'story', slug: st.slug, title: st.title, stype: st.story_type || '', excerpt: st.excerpt || '', color },
            });
          }
          members.forEach((m) => storyPointFeatures.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [m.longitude, m.latitude] },
            properties: { kind: 'story', slug: st.slug, title: st.title, stype: st.story_type || '', excerpt: st.excerpt || '', color },
          }));
        });

        // Historical marker dots (23,000+) load only when the Markers layer is
        // switched on, from their own CDN-cached file (see toggle below).
        const markerFC = fc([]);

        setData({
          counts: { pois: poiFeatures.length, routes: routeFeatures.length, regions: regionFeatures.length, stories: (storyR.data || []).length, markers: null },
          poiFC: fc(poiFeatures),
          routeFC: fc(routeFeatures),
          regionFC: fc(regionFeatures),
          storyArcFC: fc(storyArcFeatures),
          storyPtFC: fc(storyPointFeatures),
          markerFC,
          storyDetail,
        });
      } catch (e) {
        console.error('map data load failed', e);
        if (!cancelled) setErr('Some map data could not be loaded.');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const vis = (on) => (on ? 'visible' : 'none');

  // Add sources + layers once map and data are both ready.
  useEffect(() => {
    if (!mapLoaded || !data || !mapRef.current || addedRef.current) return;
    const map = mapRef.current;
    addedRef.current = true;

    const tryAdd = (fn) => { try { fn(); } catch (e) { console.error('layer add failed', e); } };

    // Regions (bottom)
    tryAdd(() => {
      map.addSource('regions', { type: 'geojson', data: data.regionFC });
      map.addLayer({ id: 'regions-fill', type: 'fill', source: 'regions', layout: { visibility: vis(state.regions) }, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.15 } });
      map.addLayer({ id: 'regions-outline', type: 'line', source: 'regions', layout: { visibility: vis(state.regions) }, paint: { 'line-color': ['get', 'color'], 'line-width': 1.5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.7 } });
    });
    // Routes
    tryAdd(() => {
      map.addSource('routes', { type: 'geojson', data: data.routeFC });
      map.addLayer({ id: 'routes-casing', type: 'line', source: 'routes', layout: { visibility: vis(state.routes), 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 6 } });
      map.addLayer({ id: 'routes-line', type: 'line', source: 'routes', layout: { visibility: vis(state.routes), 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff6b5b', 'line-width': 3.2 } });
    });
    // Stories
    tryAdd(() => {
      map.addSource('story-arcs', { type: 'geojson', data: data.storyArcFC });
      map.addLayer({ id: 'story-arcs', type: 'line', source: 'story-arcs', layout: { visibility: vis(state.stories), 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 2.4, 'line-dasharray': [1.5, 1.5], 'line-opacity': 0.9 } });
      map.addSource('story-points', { type: 'geojson', data: data.storyPtFC });
      map.addLayer({ id: 'story-rings', type: 'circle', source: 'story-points', layout: { visibility: vis(state.stories) }, paint: { 'circle-radius': 11, 'circle-color': ['get', 'color'], 'circle-opacity': 0.14, 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2 } });
    });
    // Near-me highlight rings (below the pins; populated on "Near me").
    tryAdd(() => {
      map.addSource('nearme', { type: 'geojson', data: fc([]) });
      map.addLayer({ id: 'nearme-rings', type: 'circle', source: 'nearme', paint: { 'circle-radius': 13, 'circle-color': '#2563eb', 'circle-opacity': 0.12, 'circle-stroke-color': '#2563eb', 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.85 } });
    });
    // Historical markers — individual circles, no clustering. They stay distinct
    // and spread apart as you zoom in: small bronze dots at statewide view that
    // grow into separate, tappable circles up close, rather than gathering into
    // one count-blob. Told markers (curated, with a note) read brighter with a
    // cream ring; cataloged markers sit flatter with a dark bronze edge.
    tryAdd(() => {
      map.addSource('markers', { type: 'geojson', data: data.markerFC });
      map.addLayer({
        id: 'markers-layer', type: 'circle', source: 'markers',
        layout: { visibility: vis(state.markers) },
        paint: {
          'circle-color': ['case', ['get', 'told'], '#c89a5e', '#a9763e'],
          // Radius scales with zoom so dense points separate as you zoom in
          // instead of overlapping into a single mass.
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            5, ['case', ['get', 'told'], 3, 2.1],
            9, ['case', ['get', 'told'], 4.6, 3.4],
            13, ['case', ['get', 'told'], 7, 5.4],
            16, ['case', ['get', 'told'], 9, 7],
          ],
          'circle-opacity': 0.9,
          'circle-stroke-color': ['case', ['get', 'told'], '#f3e4c4', '#5e4427'],
          'circle-stroke-width': ['case', ['get', 'told'], 2, 1.2],
        },
      });
    });
    // POIs (top)
    tryAdd(() => {
      map.addSource('pois', { type: 'geojson', data: data.poiFC });
      // Biggest first: a place's rank (1 famous, 2 worth a stop, 3 local) sets the
      // zoom at which its pin and its name appear. Names of higher ranks win
      // when two would overlap.
      map.addLayer({
        id: 'pois-layer', type: 'circle', source: 'pois',
        filter: ['<=', ['get', 'minz'], ['zoom']],
        layout: { visibility: vis(state.pois), 'circle-sort-key': ['-', 0, ['get', 'rank']] },
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, ['match', ['get', 'rank'], 1, 4, 2, 3.5, 3], 8, ['match', ['get', 'rank'], 1, 7, 2, 5.5, 4.5]], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 3, 1, 8, ['match', ['get', 'rank'], 1, 2, 1.6]] },
      });
      map.addLayer({
        id: 'pois-labels', type: 'symbol', source: 'pois',
        filter: ['<=', ['get', 'lz'], ['zoom']],
        layout: {
          visibility: vis(state.pois),
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['match', ['get', 'rank'], 1, 12.5, 2, 11.5, 11],
          'text-anchor': 'top', 'text-offset': [0, 0.8], 'text-max-width': 9, 'text-padding': 4,
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'text-color': '#1f2433', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
      });
    });

    ['pois-layer', 'routes-line', 'regions-fill', 'story-arcs', 'story-rings', 'markers-layer'].forEach((id) => {
      if (!map.getLayer(id)) return;
      map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
    });

    // Frame the map on every place.
    try {
      const b = new maplibregl.LngLatBounds();
      data.poiFC.features.forEach((f) => b.extend(f.geometry.coordinates));
      if (!b.isEmpty()) map.fitBounds(b, { padding: 40, maxZoom: 9, duration: 0 });
    } catch (e) { /* keep default view */ }

    // "+N more" hint: places inside the view that this zoom does not show yet.
    const countHidden = () => {
      try {
        const z = Math.floor(map.getZoom()); const bb = map.getBounds(); const fm = famRef.current; let n = 0; let all = 0;
        for (const f of data.poiFC.features) {
          if (fm && f.properties.fam !== fm) continue;
          if (!bb.contains(f.geometry.coordinates)) continue;
          all++;
          if (f.properties.minz > z) n++;
        }
        setMore(n); setInView(all);
      } catch (e) { setMore(0); setInView(0); }
    };
    countRef.current = countHidden;
    map.on('moveend', countHidden);
    countHidden();

    // Unified click → doorway sheet (priority: pins above lines above areas).
    map.on('click', (e) => {
      const order = [['pois-layer'], ['markers-layer'], ['story-rings'], ['story-arcs'], ['routes-line'], ['regions-fill']];
      for (const [id] of order) {
        if (!map.getLayer(id) || map.getLayoutProperty(id, 'visibility') === 'none') continue;
        const hits = map.queryRenderedFeatures(e.point, { layers: [id] });
        if (hits.length) { setSheet({ ...hits[0].properties }); return; }
      }
      setSheet(null);
    });
  }, [mapLoaded, data, state]);

  function placeUserMarker(lng, lat) {
    const map = mapRef.current;
    if (!map) return;
    if (userMarkerRef.current) { userMarkerRef.current.setLngLat([lng, lat]); return; }
    const el = document.createElement('div');
    el.style.cssText = 'width:18px;height:18px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 0 0 4px rgba(37,99,235,.25),0 1px 4px rgba(0,0,0,.4)';
    userMarkerRef.current = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
  }

  function locateMe() {
    const map = mapRef.current;
    if (!map) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoErr('Location isn’t available on this device.');
      return;
    }
    setGeoErr('');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        placeUserMarker(lng, lat);
        try { map.flyTo({ center: [lng, lat], zoom: 9, duration: 900 }); } catch (e) { /* keep view */ }
        try {
          const nearRes = await fetch(`/api/data?kind=nearme&lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`);
          if (!nearRes.ok) throw new Error('nearme ' + nearRes.status);
          const rows = await nearRes.json();
          const list = Array.isArray(rows) ? rows : [];
          const src = map.getSource('nearme');
          if (src) src.setData(fc(list
            .filter((r) => r.longitude != null && r.latitude != null)
            .map((r) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.longitude, r.latitude] }, properties: {} }))));
          setSheet({ kind: 'nearme', list });
        } catch (e) {
          console.error('nearme rpc failed', e);
          setGeoErr('Couldn’t load nearby places. Try again.');
        } finally {
          setLocating(false);
        }
      },
      (e) => {
        setLocating(false);
        setGeoErr(e && e.code === 1
          ? 'Location permission is blocked. Enable it to use Near me.'
          : 'Couldn’t get your location. Try again.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  // Honor the homepage "What's near me?" door: /map?near=1 auto-runs the locate
  // flow once the map is ready, so the button delivers on its promise instead of
  // dropping the reader on a cold statewide view. Fires once; manual "Near me"
  // is unchanged.
  useEffect(() => {
    if (!mapLoaded || autoNearRef.current) return;
    let wantsNear = false;
    try {
      wantsNear = new URLSearchParams(window.location.search).get('near') === '1';
    } catch (e) { /* no query string available */ }
    if (wantsNear) {
      autoNearRef.current = true;
      locateMe();
    }
  }, [mapLoaded]);

  // Near-me highlight rings and the location dot belong to the "Closest places"
  // sheet — they're a momentary highlight, not a toggleable layer. Once that
  // sheet is dismissed (or any other sheet opens), clear them so the map resets
  // to a clean state instead of stranding blue circles that answer to no toggle.
  useEffect(() => {
    if (sheet && sheet.kind === 'nearme') return;
    const map = mapRef.current;
    if (!map) return;
    try {
      const src = map.getSource('nearme');
      if (src) src.setData(fc([]));
    } catch (e) { /* source not added yet */ }
    if (userMarkerRef.current) { userMarkerRef.current.remove(); userMarkerRef.current = null; }
  }, [sheet]);

  // Narrow the pins, names, hint and list to one kind of place ('' = all).
  function pickFam(next) {
    famRef.current = next; setFam(next);
    const map = mapRef.current;
    if (map) {
      if (map.getLayer('pois-layer')) map.setFilter('pois-layer', zoomFilter('minz', next));
      if (map.getLayer('pois-labels')) map.setFilter('pois-labels', zoomFilter('lz', next));
    }
    if (countRef.current) countRef.current();
  }

  // Every place inside the current view, famous first, whether or not its pin shows yet.
  function openList() {
    const map = mapRef.current;
    if (!map || !data) return;
    const bb = map.getBounds(); const fm = famRef.current;
    const rows = [];
    for (const f of data.poiFC.features) {
      if (fm && f.properties.fam !== fm) continue;
      if (bb.contains(f.geometry.coordinates)) rows.push(f.properties);
    }
    rows.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
    setSheet({ kind: 'inview', total: rows.length, list: rows.slice(0, 150) });
  }

  function toggle(layer) {
    const next = { ...state, [layer]: !state[layer] };
    setState(next);
    const groups = { pois: ['pois-layer', 'pois-labels'], routes: ['routes-casing', 'routes-line'], regions: ['regions-fill', 'regions-outline'], stories: ['story-arcs', 'story-rings'], markers: ['markers-layer'] };
    const map = mapRef.current;
    if (map) groups[layer].forEach((id) => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(next[layer])); });
    if (layer === 'markers' && next.markers && !markersLoadedRef.current) loadMarkerDots();
  }

  // First time the Markers layer is switched on, fetch every marker as a
  // light dot ([lng, lat, slug, name]) and hand it to the map.
  async function loadMarkerDots() {
    markersLoadedRef.current = true;
    try {
      const res = await fetch('/api/marker-points');
      if (!res.ok) throw new Error('marker-points ' + res.status);
      const rows = await res.json();
      const feats = (Array.isArray(rows) ? rows : []).map(([lng, lat, slug, name]) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: { kind: 'marker', slug: slug || '', name, told: !!slug },
      }));
      const src = mapRef.current && mapRef.current.getSource('markers');
      if (src) src.setData(fc(feats));
      setData((d) => (d ? { ...d, counts: { ...d.counts, markers: feats.length } } : d));
    } catch (e) {
      console.error('marker dots failed', e);
      markersLoadedRef.current = false;
    }
  }

  const c = data ? data.counts : null;
  const toggles = [
    { key: 'pois', label: 'Places', sw: <span style={{ width: 13, height: 13, borderRadius: '50%', background: '#ff6b5b' }} /> },
    { key: 'routes', label: 'Routes', sw: <span style={{ width: 16, height: 4, borderRadius: 2, background: '#ff6b5b' }} /> },
    { key: 'regions', label: 'Regions', sw: <span style={{ width: 13, height: 13, borderRadius: 4, background: 'rgba(124,92,252,.35)', border: '1px solid #7c5cfc' }} /> },
    { key: 'stories', label: 'Stories', sw: <span style={{ width: 16, borderTop: '3px dashed #7c5cfc' }} /> },
    { key: 'markers', label: 'Markers', sw: <span style={{ width: 13, height: 13, borderRadius: '50%', background: '#a9763e', border: '1px solid #5e4427' }} /> },
  ];

  // Sheet content
  let sheetEl = null;
  if (sheet) {
    const k = sheet.kind;
    const close = () => setSheet(null);
    if (k === 'poi') {
      sheetEl = doorwaySheet(close, getCategoryColor(sheet.category), cap(sheet.category), sheet.name, null, sheet.tagline, null, 'Open the place →', `/poi/${sheet.slug}`);
    } else if (k === 'route') {
      sheetEl = doorwaySheet(close, '#ff6b5b', 'Route', sheet.name, sheet.miles ? `${Math.round(sheet.miles)} miles` : '', sheet.desc, null, 'Open the route →', `/route/${sheet.slug}`);
    } else if (k === 'region') {
      sheetEl = doorwaySheet(close, sheet.color, 'Region', sheet.name, sheet.count ? `${sheet.count} places` : '', sheet.desc, null, 'Open the region →', `/region/${sheet.slug}`);
    } else if (k === 'story') {
      const det = (data && data.storyDetail[sheet.slug]) || { connects: [] };
      sheetEl = doorwaySheet(close, sheet.color, `${sheet.stype} · Story`, sheet.title, '', sheet.excerpt, det.connects, 'Read the story →', `/story/${sheet.slug}`);
    } else if (k === 'marker') {
      sheetEl = markerSheet(close, sheet);
    } else if (k === 'nearme') {
      sheetEl = nearmeSheet(close, sheet.list || []);
    } else if (k === 'inview') {
      sheetEl = inviewSheet(close, sheet.list || [], sheet.total || 0, (FAMILIES.find((x) => x[0] === fam) || [])[1]);
    }
  }

  return (
    <div style={{ position: 'relative', height: 'calc(100dvh - 0px)', display: 'flex', flexDirection: 'column', background: '#1a1a2e', fontFamily: "'Outfit', sans-serif" }}>
      <style>{`
        .nm-toggle{flex:0 0 auto;display:flex;align-items:center;gap:7px;border-radius:999px;padding:7px 13px 7px 10px;font-size:13px;font-weight:500;cursor:pointer;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#cdd0e0;transition:all .15s}
        .nm-toggle[aria-pressed="true"]{background:#fff;color:#1a1a2e;border-color:#fff}
        .nm-chip{flex:0 0 auto;border-radius:999px;padding:5px 11px;font-size:12px;font-weight:500;cursor:pointer;border:1px solid rgba(255,255,255,.16);background:transparent;color:#b9bdd3;font-family:'Outfit',sans-serif}
        .nm-chip[aria-pressed="true"]{background:#4ECDC4;color:#10202a;border-color:#4ECDC4;font-weight:600}
        .nm-sheet{position:fixed;left:0;right:0;bottom:0;z-index:30;padding:0 10px 10px;animation:nmUp .28s cubic-bezier(.3,.8,.3,1)}
        @keyframes nmUp{from{transform:translateY(110%)}to{transform:translateY(0)}}
      `}</style>

      <header style={{ padding: '11px 16px 9px', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flex: '0 0 auto' }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.18em', textTransform: 'uppercase', color: '#9aa0c0' }}>Open Road Guide</div>
          <h1 style={{ fontFamily: "'Fraunces', serif", fontWeight: 600, fontSize: 21, margin: '1px 0 0', letterSpacing: '-.01em' }}>The Map</h1>
        </div>
        {c && <div style={{ fontSize: 11.5, color: '#9aa0c0', textAlign: 'right', lineHeight: 1.3 }}>{c.pois} places · {c.routes} routes<br />{c.regions} regions · {c.stories} stories</div>}
      </header>

      <div style={{ display: 'flex', gap: 7, padding: '2px 14px 11px', overflowX: 'auto', flex: '0 0 auto' }}>
        {toggles.map((t) => (
          <button key={t.key} className="nm-toggle" aria-pressed={state[t.key]} onClick={() => toggle(t.key)}>
            {t.sw}{t.label}
          </button>
        ))}
      </div>

      {state.pois && data && (
        <div style={{ display: 'flex', gap: 6, padding: '0 14px 10px', overflowX: 'auto', flex: '0 0 auto' }}>
          <button className="nm-chip" aria-pressed={fam === ''} onClick={() => pickFam('')}>All places</button>
          {FAMILIES.map(([key, label]) => (
            <button key={key} className="nm-chip" aria-pressed={fam === key} onClick={() => pickFam(fam === key ? '' : key)}>{label}</button>
          ))}
        </div>
      )}

      <div ref={mapContainer} style={{ flex: '1 1 auto', width: '100%' }} />

      {!data && !err && (
        <div style={{ position: 'absolute', top: '52%', left: 0, right: 0, textAlign: 'center', color: '#cdd0e0', fontSize: 13 }}>Loading the map…</div>
      )}
      {err && (
        <div style={{ position: 'absolute', top: 110, left: 16, right: 16, background: 'rgba(255,107,91,.15)', color: '#ffd7d1', borderRadius: 10, padding: '8px 12px', fontSize: 12.5 }}>{err}</div>
      )}
      {more > 0 && state.pois && !sheet && !err && !geoErr && (
        <div style={{ position: 'absolute', top: 148, left: 0, right: 0, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
          <div style={{ background: 'rgba(31,36,51,.86)', color: '#fff', borderRadius: 999, padding: '6px 13px', fontSize: 12.5, fontWeight: 600, boxShadow: '0 2px 8px rgba(0,0,0,.25)' }}>
            +{more.toLocaleString('en-US')} more {more === 1 ? 'place' : 'places'} here · zoom in
          </div>
        </div>
      )}
      {geoErr && (
        <div style={{ position: 'absolute', top: err ? 150 : 110, left: 16, right: 16, background: 'rgba(255,107,91,.15)', color: '#ffd7d1', borderRadius: 10, padding: '8px 12px', fontSize: 12.5, textAlign: 'center' }}>{geoErr}</div>
      )}

      {data && !sheet && state.pois && inView > 0 && (
        <button
          onClick={openList}
          aria-label="List the places in view"
          style={{ position: 'fixed', right: 14, bottom: 16, zIndex: 20, display: 'inline-flex', alignItems: 'center', gap: 7, background: '#fff', color: '#1a1a2e', border: 'none', borderRadius: 999, padding: '11px 15px', fontSize: 13.5, fontWeight: 600, cursor: 'pointer', boxShadow: '0 4px 14px rgba(0,0,0,.3)', fontFamily: "'Outfit', sans-serif" }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#1a1a2e" strokeWidth="2.4" strokeLinecap="round">
            <line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="20" y2="18" />
          </svg>
          List · {inView.toLocaleString('en-US')}
        </button>
      )}

      {data && !sheet && (
        <button
          onClick={locateMe}
          disabled={locating}
          aria-label="Find places near me"
          style={{ position: 'fixed', left: 14, bottom: 16, zIndex: 20, display: 'inline-flex', alignItems: 'center', gap: 8, background: '#ff6b5b', color: '#fff', border: 'none', borderRadius: 999, padding: '11px 16px', fontSize: 13.5, fontWeight: 600, cursor: locating ? 'default' : 'pointer', opacity: locating ? 0.72 : 1, boxShadow: '0 4px 14px rgba(0,0,0,.3)', fontFamily: "'Outfit', sans-serif" }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round">
            <circle cx="12" cy="12" r="4" />
            <line x1="12" y1="2" x2="12" y2="5" />
            <line x1="12" y1="19" x2="12" y2="22" />
            <line x1="2" y1="12" x2="5" y2="12" />
            <line x1="19" y1="12" x2="22" y2="12" />
          </svg>
          {locating ? 'Locating…' : 'Near me'}
        </button>
      )}

      {!sheet && (
        <div style={{ position: 'fixed', left: '50%', bottom: 68, transform: 'translateX(-50%)', zIndex: 20, maxWidth: 'calc(100% - 160px)', textAlign: 'center', background: 'rgba(26,26,46,.86)', color: '#fff', fontSize: 12.5, padding: '8px 14px', borderRadius: 999, pointerEvents: 'none' }}>
          Tap any pin, road, area, or story arc to open its page
        </div>
      )}

      {sheetEl}
    </div>
  );
}

function doorwaySheet(close, color, typeLabel, name, meta, body, connects, doorLabel, href) {
  return (
    <div className="nm-sheet">
      <div style={{ maxWidth: 680, margin: '0 auto', background: '#fff', borderRadius: '20px 20px 16px 16px', boxShadow: '0 -10px 40px rgba(0,0,0,.28)', padding: '16px 18px 18px', position: 'relative' }}>
        <div style={{ width: 38, height: 4, borderRadius: 2, background: '#e2ddd2', margin: '2px auto 12px' }} />
        <button onClick={close} aria-label="Close" style={{ position: 'absolute', top: 13, right: 14, width: 30, height: 30, border: 'none', borderRadius: '50%', background: '#f3f0e8', color: '#6b7280', fontSize: 17, cursor: 'pointer', lineHeight: 1 }}>×</button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 10.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color }}>
          <span style={{ width: 9, height: 9, borderRadius: '50%', background: color, display: 'inline-block' }} />{typeLabel}
        </div>
        <h2 style={{ fontFamily: "'Fraunces', serif", fontWeight: 600, fontSize: 21, margin: '6px 0 3px', lineHeight: 1.12, paddingRight: 30 }}>{name}</h2>
        {meta ? <div style={{ fontSize: 12.5, color: '#6b7280', marginBottom: 9 }}>{meta}</div> : null}
        {body ? <p style={{ fontSize: 14, lineHeight: 1.5, color: '#3c4256', margin: '0 0 14px' }}>{body}</p> : <div style={{ height: 6 }} />}
        {connects && connects.length ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '0 0 14px' }}>
            <div style={{ fontSize: 11, color: '#6b7280', width: '100%', marginBottom: 2 }}>Connects these places</div>
            {connects.map((n) => (
              <span key={n} style={{ fontSize: 12, background: '#f6f3ec', border: '1px solid #ece9e2', borderRadius: 999, padding: '5px 10px' }}>{n}</span>
            ))}
          </div>
        ) : null}
        <Link href={href} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7, background: '#1a1a2e', color: '#fff', textDecoration: 'none', fontWeight: 600, fontSize: 14, borderRadius: 12, padding: '12px 16px', width: '100%' }}>{doorLabel}</Link>
      </div>
    </div>
  );
}

function markerSheet(close, m) {
  const color = '#a9763e';
  return (
    <div className="nm-sheet">
      <div style={{ maxWidth: 680, margin: '0 auto', background: '#fff', borderRadius: '20px 20px 16px 16px', boxShadow: '0 -10px 40px rgba(0,0,0,.28)', padding: '16px 18px 18px', position: 'relative' }}>
        <div style={{ width: 38, height: 4, borderRadius: 2, background: '#e2ddd2', margin: '2px auto 12px' }} />
        <button onClick={close} aria-label="Close" style={{ position: 'absolute', top: 13, right: 14, width: 30, height: 30, border: 'none', borderRadius: '50%', background: '#f3f0e8', color: '#6b7280', fontSize: 17, cursor: 'pointer', lineHeight: 1 }}>×</button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 10.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color }}>
          <span style={{ width: 9, height: 9, borderRadius: '50%', background: color, display: 'inline-block' }} />Historical Marker
        </div>
        <h2 style={{ fontFamily: "'Fraunces', serif", fontWeight: 600, fontSize: 21, margin: '6px 0 12px', lineHeight: 1.12, paddingRight: 30 }}>{m.name}</h2>
        {m.slug ? (
          <a href={`/marker/${m.slug}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 600, color: '#1a1a2e', textDecoration: 'none', borderBottom: '1px solid #d8d2c4', paddingBottom: 1 }}>Read the marker&rsquo;s story →</a>
        ) : null}
      </div>
    </div>
  );
}

function inviewSheet(close, list, total, famLabel) {
  return (
    <div className="nm-sheet">
      <div style={{ maxWidth: 680, margin: '0 auto', background: '#fff', borderRadius: '20px 20px 16px 16px', boxShadow: '0 -10px 40px rgba(0,0,0,.28)', padding: '14px 16px 16px', position: 'relative' }}>
        <div style={{ width: 38, height: 4, borderRadius: 2, background: '#e2ddd2', margin: '2px auto 12px' }} />
        <button onClick={close} aria-label="Close" style={{ position: 'absolute', top: 13, right: 14, width: 30, height: 30, border: 'none', borderRadius: '50%', background: '#f3f0e8', color: '#6b7280', fontSize: 17, cursor: 'pointer', lineHeight: 1 }}>×</button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 10.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: '#0f8f86' }}>
          <span style={{ width: 9, height: 9, borderRadius: '50%', background: '#4ECDC4', display: 'inline-block' }} />In this view{famLabel ? ` · ${famLabel}` : ''}
        </div>
        <h2 style={{ fontFamily: "'Fraunces', serif", fontWeight: 600, fontSize: 21, margin: '6px 0 2px', lineHeight: 1.12 }}>{total.toLocaleString('en-US')} {total === 1 ? 'place' : 'places'}</h2>
        {total > list.length && (
          <p style={{ fontSize: 12.5, lineHeight: 1.4, color: '#6b7280', margin: '4px 0 0' }}>Showing the first {list.length}, best known first. Zoom in to narrow the list.</p>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '50dvh', overflowY: 'auto', margin: '10px 0 0' }}>
          {list.map((r) => (
            <Link key={r.slug} href={`/poi/${r.slug}`} style={{ display: 'flex', gap: 11, alignItems: 'center', textDecoration: 'none', color: 'inherit', background: '#f9f7f1', border: '1px solid #ece9e2', borderRadius: 13, padding: 8 }}>
              {r.hasThumb
                ? <img src={r.thumb} alt="" loading="lazy" style={{ width: 54, height: 54, borderRadius: 9, objectFit: 'cover', flex: '0 0 auto' }} />
                : <div style={{ width: 54, height: 54, borderRadius: 9, background: getCategoryColor(r.category), flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22 }}>{getCategoryEmoji(r.category)}</div>}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontFamily: "'Fraunces', serif", fontWeight: 600, fontSize: 15.5, lineHeight: 1.15, color: '#1a1a2e' }}>{r.name}</div>
                <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  <span style={{ color: getCategoryColor(r.category), fontWeight: 600 }}>{cap(r.category)}</span>{r.tagline ? ` · ${r.tagline}` : ''}
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

function nearmeSheet(close, list) {
  return (
    <div className="nm-sheet">
      <div style={{ maxWidth: 680, margin: '0 auto', background: '#fff', borderRadius: '20px 20px 16px 16px', boxShadow: '0 -10px 40px rgba(0,0,0,.28)', padding: '14px 16px 16px', position: 'relative' }}>
        <div style={{ width: 38, height: 4, borderRadius: 2, background: '#e2ddd2', margin: '2px auto 12px' }} />
        <button onClick={close} aria-label="Close" style={{ position: 'absolute', top: 13, right: 14, width: 30, height: 30, border: 'none', borderRadius: '50%', background: '#f3f0e8', color: '#6b7280', fontSize: 17, cursor: 'pointer', lineHeight: 1 }}>×</button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 10.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: '#2563eb' }}>
          <span style={{ width: 9, height: 9, borderRadius: '50%', background: '#2563eb', display: 'inline-block' }} />Near you
        </div>
        <h2 style={{ fontFamily: "'Fraunces', serif", fontWeight: 600, fontSize: 21, margin: '6px 0 2px', lineHeight: 1.12 }}>Closest places</h2>
        {list.length === 0 ? (
          <p style={{ fontSize: 14, lineHeight: 1.5, color: '#3c4256', margin: '8px 0 4px' }}>No nearby places found from here.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '46dvh', overflowY: 'auto', margin: '10px 0 0' }}>
            {list.map((r) => (
              <Link key={r.slug} href={`/poi/${r.slug}`} style={{ display: 'flex', gap: 11, alignItems: 'center', textDecoration: 'none', color: 'inherit', background: '#f9f7f1', border: '1px solid #ece9e2', borderRadius: 13, padding: 8 }}>
                {hasThumbImage(r)
                  ? <img src={thumbImage(r, 160)} alt="" style={{ width: 54, height: 54, borderRadius: 9, objectFit: 'cover', flex: '0 0 auto' }} />
                  : <div style={{ width: 54, height: 54, borderRadius: 9, background: getCategoryColor(r.category), flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22 }}>{getCategoryEmoji(r.category)}</div>}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontFamily: "'Fraunces', serif", fontWeight: 600, fontSize: 15.5, lineHeight: 1.15, color: '#1a1a2e' }}>{r.name}</div>
                  <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    <span style={{ color: getCategoryColor(r.category), fontWeight: 600 }}>{cap(r.category)}</span>{r.nearest_city ? ` · ${r.nearest_city}` : ''}
                  </div>
                </div>
                <div style={{ textAlign: 'right', flex: '0 0 auto' }}>
                  <div style={{ fontWeight: 700, fontSize: 15, color: '#1a1a2e' }}>{fmtMiles(r.distance_miles)}</div>
                  <div style={{ fontSize: 9.5, color: '#9aa0c0', letterSpacing: '.06em' }}>MILES</div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
