import maplibregl from 'maplibre-gl';

// Makes a map, or returns null (and hides its box) when the browser can't draw
// one. Callers must stop when they get null, and the rest of the page carries on.
export function createMap(options) {
  try {
    return new maplibregl.Map(options);
  } catch (err) {
    console.warn('Map not drawn: this browser has no WebGL.');
    if (options.container && options.container.style) options.container.style.display = 'none';
    return null;
  }
}
