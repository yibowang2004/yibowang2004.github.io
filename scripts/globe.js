import { geoBounds, geoContains, geoDistance, geoGraticule, geoOrthographic, geoPath } from './vendor/d3-geo.js';

const START = [90, 26];
const DETAIL_ZOOM = 2.25;
const MAX_ZOOM = 360;
const radians = Math.PI / 180;
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const wrap = lng => ((lng + 180) % 360 + 360) % 360 - 180;
const colors = {
  land: '#f6f1ee', border: '#b4a8b4', province: '#c6b9c3', visited: '#ad8e9f',
  selected: '#6c506b', pin: '#805c72', grid: 'rgba(118,105,131,.23)', rim: '#b9acbb',
};

// A spherical bounding cap lets us skip individual islands and provinces outside the view.
function polygonParts(feature) {
  const geometry = feature.geometry;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.map(coordinates => {
    const shape = { type: 'Polygon', coordinates };
    const [[west, south], [east, north]] = geoBounds(shape);
    const span = east >= west ? east - west : east + 360 - west;
    const center = [wrap(west + span / 2), (south + north) / 2];
    const radius = span >= 180 ? Math.PI : Math.max(geoDistance(center, [west, south]), geoDistance(center, [east, north]));
    return { shape, center, radius };
  });
}

// D3 performs spherical horizon clipping and rectangular viewport clipping before these calls.
class PathSink {
  reset() { this.shape = new Path2D(); this.visible = false; }
  moveTo(x, y) { this.visible = true; this.shape.moveTo(x, y); }
  lineTo(x, y) { this.shape.lineTo(x, y); }
  closePath() { this.shape.closePath(); }
}

export function createGlobe(canvas, { countries, index, loadRegions, visited = [], onSelect, onCountry, onChange, onError }) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not display the globe.');
  const projection = geoOrthographic().precision(.55);
  const sink = new PathSink();
  const path = geoPath(projection, sink);
  const grid = geoGraticule().step([20, 20])();
  const atlas = countries.features.map(feature => ({ feature, parts: polygonParts(feature) }));
  const countriesById = new Map(index.countries.map(country => [country.id, country]));
  const regionsById = new Map();
  for (const country of index.countries) {
    for (const region of country.regions) regionsById.set(region.id, { ...region, countryId: country.id });
  }

  const cache = new Map();
  const loading = new Map();
  const failures = new Map();
  const pointers = new Map();
  const controller = new AbortController();
  const visitedPlaces = new Map();
  const marked = new Set();
  let center = [...START], zoom = 1, width = 0, height = 0, dpr = 1;
  let selected = '', frame = 0, loadTimer = 0, destroyed = false, lastZoom = 0;
  let visibleCountries = [], hits = [], pins = [], pointerStart, priorGesture, hovered, dragged;
  let focusRevision = 0;

  function queueDraw() {
    if (!destroyed && !frame) frame = requestAnimationFrame(draw);
  }

  function setVisited(places) {
    visitedPlaces.clear();
    marked.clear();
    for (const place of places) {
      const region = typeof place === 'string' ? regionsById.get(place) : place;
      if (!region) continue;
      visitedPlaces.set(region.id, region);
      marked.add(region.regionId || region.id);
    }
    queueDraw();
  }

  function ensureRegions(countryId) {
    if (cache.has(countryId)) return Promise.resolve(cache.get(countryId));
    if (loading.has(countryId)) return loading.get(countryId);
    if (!countriesById.get(countryId)?.regions.length) return Promise.resolve([]);
    const request = Promise.resolve().then(() => loadRegions(countryId)).then(collection => {
      if (destroyed) return [];
      const entries = collection.features.map(feature => ({
        feature: { ...feature, properties: { ...feature.properties, countryId } }, parts: polygonParts(feature),
      }));
      cache.set(countryId, entries);
      failures.delete(countryId);
      return entries;
    }).catch(error => {
      failures.set(countryId, Date.now());
      if (!destroyed) onError?.(error, countryId);
      return [];
    }).finally(() => { loading.delete(countryId); queueDraw(); });
    loading.set(countryId, request);
    return request;
  }

  function loadVisible() {
    clearTimeout(loadTimer);
    if (zoom < DETAIL_ZOOM || destroyed) return;
    const needed = visibleCountries.filter(id => countriesById.get(id)?.regions.length && !cache.has(id) && !loading.has(id)
      && (!failures.has(id) || Date.now() - failures.get(id) > 30000));
    needed.sort((a, b) => geoDistance(center, countriesById.get(a).center) - geoDistance(center, countriesById.get(b).center));
    for (const id of needed.slice(0, Math.max(0, 4 - loading.size))) ensureRegions(id);
  }

  function draw() {
    frame = 0;
    width = canvas.clientWidth; height = canvas.clientHeight;
    if (!width || !height || destroyed) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * dpr), pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth; canvas.height = pixelHeight;
    }
    const cx = width / 2, cy = height / 2;
    const radius = Math.min(width, height) * .435 * zoom;
    const field = Math.asin(Math.min(1, Math.hypot(cx, cy) / radius));
    projection.translate([cx, cy]).scale(radius).rotate([-center[0], -center[1], 0]).clipExtent([[-2, -2], [width + 2, height + 2]]);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = 'round';
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    if (zoom < 1.4) {
      ctx.shadowColor = 'rgba(84,66,89,.11)'; ctx.shadowBlur = 15; ctx.shadowOffsetY = 5;
    }
    const ocean = ctx.createRadialGradient(cx - radius * .3, cy - radius * .32, radius * .1, cx, cy, radius * 1.15);
    ocean.addColorStop(0, '#e5e3eb'); ocean.addColorStop(.78, '#dedbe6'); ocean.addColorStop(1, '#cbc6d6');
    ctx.fillStyle = ocean; ctx.fill(); ctx.restore();

    sink.reset(); path(grid);
    ctx.strokeStyle = colors.grid; ctx.lineWidth = .55; ctx.stroke(sink.shape);
    const nextHits = [], nowVisible = [], nextPins = [];
    let outline;
    function projectParts(parts) {
      sink.reset();
      for (const part of parts) {
        if (geoDistance(center, part.center) <= part.radius + field + .015) path(part.shape);
      }
      return sink.visible ? sink.shape : null;
    }
    const regional = zoom >= DETAIL_ZOOM;
    for (const { feature, parts } of atlas) {
      const shape = projectParts(parts);
      if (!shape) continue;
      nowVisible.push(feature.id);
      if (!regional || !cache.get(feature.id)?.length) {
        ctx.fillStyle = colors.land; ctx.fill(shape);
        ctx.strokeStyle = colors.border; ctx.lineWidth = regional ? 1.05 : .75; ctx.stroke(shape);
      }
      nextHits.push({ feature, shape });
    }
    if (regional) {
      // Region coastlines are more detailed and can include small islands absent at world scale.
      for (const entries of cache.values()) {
        for (const { feature, parts } of entries) {
          const shape = projectParts(parts);
          if (!shape) continue;
          const isVisited = marked.has(feature.id);
          ctx.fillStyle = isVisited ? colors.visited : colors.land; ctx.fill(shape);
          if (feature.id === selected) {
            if (!isVisited) { ctx.fillStyle = '#e2d5df'; ctx.fill(shape); }
            outline = shape;
          }
          ctx.strokeStyle = colors.province; ctx.lineWidth = .7; ctx.stroke(shape);
          nextHits.push({ feature, shape, region: true });
        }
      }
      if (outline) { ctx.strokeStyle = colors.selected; ctx.lineWidth = 1.7; ctx.stroke(outline); }
    }
    for (const region of visitedPlaces.values()) {
      if (geoDistance(center, region.center) > Math.PI / 2 - .01) continue;
      const [x, y] = projection(region.center);
      if (x < -8 || y < -8 || x > width + 8 || y > height + 8) continue;
      ctx.beginPath(); ctx.arc(x, y, region.id === selected ? 4.5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = colors.pin; ctx.fill(); ctx.strokeStyle = '#faf7f8'; ctx.lineWidth = 1.5; ctx.stroke();
      nextPins.push({ x, y, region });
    }
    ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.strokeStyle = colors.rim; ctx.lineWidth = 1; ctx.stroke();
    if (hovered && !pointers.size) label(hovered.name, hovered.x, hovered.y);
    hits = nextHits; pins = nextPins; visibleCountries = nowVisible;
    clearTimeout(loadTimer);
    if (zoom >= DETAIL_ZOOM) loadTimer = setTimeout(loadVisible, 100);
    if (zoom !== lastZoom) {
      lastZoom = zoom; onChange?.({ zoom, minZoom: 1, maxZoom: MAX_ZOOM, detail: zoom >= DETAIL_ZOOM });
    }
  }

  function label(name, x, y) {
    ctx.save(); ctx.font = '13px "DM Sans", sans-serif'; ctx.textBaseline = 'middle';
    const w = Math.min(width - 12, ctx.measureText(name).width + 18);
    const left = clamp(x + 12, 6, width - w - 6), top = clamp(y + 12, 6, height - 32);
    ctx.fillStyle = '#f8f6f9'; ctx.fillRect(left, top, w, 25);
    ctx.strokeStyle = '#b9aebb'; ctx.lineWidth = .7; ctx.strokeRect(left, top, w, 25);
    ctx.fillStyle = '#584e60'; ctx.fillText(name, left + 9, top + 13, w - 18); ctx.restore();
  }

  function pointOnCanvas(event) {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }
  function placeLabel({ name, countryId }) {
    const country = countriesById.get(countryId)?.name;
    return country && country !== name ? name + ', ' + country : name;
  }
  function hitAt([x, y]) {
    let nearest, distance = 7;
    for (const pin of pins) {
      const d = Math.hypot(x - pin.x, y - pin.y);
      if (d <= distance) { nearest = pin; distance = d; }
    }
    if (nearest) return { pin: nearest, name: placeLabel(nearest.region) };
    for (let i = hits.length - 1; i >= 0; i--) {
      const hit = hits[i];
      if (ctx.isPointInPath(hit.shape, x * dpr, y * dpr)) return { ...hit, name: placeLabel(hit.feature.properties) };
    }
    return null;
  }

  function fit(parts, target, minimum) {
    if (!parts.length) return minimum;
    const main = parts.find(part => geoContains(part.shape, target)) || parts.reduce((a, b) => geoDistance(a.center, target) < geoDistance(b.center, target) ? a : b);
    const span = Math.min(Math.PI / 2, main.radius + geoDistance(target, main.center));
    return clamp(.78 / Math.max(.0025, Math.sin(span)), minimum, MAX_ZOOM);
  }
  function focusCountry(id) {
    const country = countriesById.get(id), geometry = atlas.find(entry => entry.feature.id === id);
    if (!country || !geometry) return;
    focusRevision++; hovered = null; selected = ''; center = [...country.center];
    zoom = fit(geometry.parts, center, DETAIL_ZOOM + .15);
    queueDraw();
    ensureRegions(id);
  }
  function focusRegion(id) {
    const region = visitedPlaces.get(id) || regionsById.get(id);
    if (!region) return;
    const revision = ++focusRevision;
    selected = id; hovered = null; center = [...region.center]; zoom = Math.max(DETAIL_ZOOM * 2, zoom); queueDraw();
    if (region.regionId) {
      // A city pin has coordinates but no boundary polygon to fit.
      zoom = Math.max(zoom, 60);
      ensureRegions(region.countryId);
      return;
    }
    ensureRegions(region.countryId).then(entries => {
      if (destroyed || focusRevision !== revision) return;
      const geometry = entries.find(entry => entry.feature.id === id);
      if (geometry) { zoom = fit(geometry.parts, region.center, DETAIL_ZOOM * 1.5); queueDraw(); }
    });
  }
  function activate(point) {
    const hit = hitAt(point);
    if (!hit) return;
    if (hit.pin) {
      const { region } = hit.pin;
      focusRegion(region.id);
      onSelect?.({ type: 'Feature', id: region.id, properties: { ...region }, geometry: null });
    } else if (hit.region) {
      selected = hit.feature.id; queueDraw(); onSelect?.(hit.feature);
    } else {
      focusCountry(hit.feature.id); onCountry?.(hit.feature.id);
    }
  }
  function pan(dx, dy) {
    const sensitivity = 1 / (projection.scale() * radians);
    center = [wrap(center[0] - dx * sensitivity / Math.max(.26, Math.cos(center[1] * radians))), clamp(center[1] + dy * sensitivity, -89.7, 89.7)];
    focusRevision++; hovered = null; queueDraw();
  }
  function zoomBy(factor) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    focusRevision++; hovered = null; zoom = clamp(zoom * factor, 1, MAX_ZOOM); queueDraw();
  }
  function reset() {
    focusRevision++; center = [...START]; zoom = 1; selected = ''; hovered = null; queueDraw();
  }
  function gesture() {
    const [a, b] = pointers.values();
    return b ? { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]) } : { x: a[0], y: a[1], d: 0 };
  }
  function listen(type, action, options = {}) {
    canvas.addEventListener(type, action, { ...options, signal: controller.signal });
  }
  canvas.style.touchAction = 'none'; canvas.style.cursor = 'grab';
  listen('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    canvas.focus({ preventScroll: true }); canvas.setPointerCapture(event.pointerId);
    const point = pointOnCanvas(event);
    pointers.set(event.pointerId, point); priorGesture = gesture(); pointerStart = point;
    dragged = pointers.size > 1; hovered = null; canvas.style.cursor = 'grabbing'; queueDraw();
  });
  listen('pointermove', event => {
    const point = pointOnCanvas(event);
    if (!pointers.has(event.pointerId)) {
      if (!pointers.size && event.pointerType === 'mouse') {
        const hit = hitAt(point);
        hovered = hit ? { name: hit.name, x: point[0], y: point[1] } : null;
        canvas.style.cursor = hit ? 'pointer' : 'grab'; queueDraw();
      }
      return;
    }
    pointers.set(event.pointerId, point);
    if (Math.hypot(point[0] - pointerStart[0], point[1] - pointerStart[1]) > 4) dragged = true;
    const next = gesture();
    if (dragged) {
      if (next.d && priorGesture.d) zoomBy(next.d / priorGesture.d);
      pan(next.x - priorGesture.x, next.y - priorGesture.y);
    }
    priorGesture = next;
  });
  function release(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (pointers.size) { priorGesture = gesture(); return; }
    canvas.style.cursor = 'grab';
    if (event.type === 'pointerup' && !dragged) activate(pointOnCanvas(event));
  }
  listen('pointerup', release); listen('pointercancel', release); listen('lostpointercapture', release);
  listen('pointerleave', () => { if (hovered) { hovered = null; queueDraw(); } });
  listen('wheel', event => {
    if (document.activeElement !== canvas && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
    zoomBy(Math.exp(-clamp(pixels, -250, 250) * .0025));
  }, { passive: false });
  listen('keydown', event => {
    const step = Math.max(18, Math.min(width, height) * .12);
    switch (event.key) {
      case 'ArrowLeft': pan(step, 0); break;
      case 'ArrowRight': pan(-step, 0); break;
      case 'ArrowUp': pan(0, step); break;
      case 'ArrowDown': pan(0, -step); break;
      case '+': case '=': zoomBy(1.6); break;
      case '-': zoomBy(1 / 1.6); break;
      case 'Home': reset(); break;
      case 'Enter': activate([width / 2, height / 2]); break;
      default: return;
    }
    event.preventDefault();
  });
  const observer = new ResizeObserver(queueDraw); observer.observe(canvas); setVisited(visited);
  return {
    zoomBy, reset, focusCountry, focusRegion, setVisited,
    destroy() { destroyed = true; controller.abort(); observer.disconnect(); cancelAnimationFrame(frame); clearTimeout(loadTimer); },
  };
}
