import type { LayerSpecification, Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';

/** Clean OpenFreeMap vector style (Liberty) refined toward high-contrast Google/Apple Maps aesthetics. */
export const DEFAULT_VECTOR_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

export type MapTheme = 'light' | 'dark';

const POI_LAYER_PATTERNS = ['poi', 'amenity', 'shop', 'housenumber', 'aerodrome_label'];

export function isThirdPartyPoiLayer(layer: LayerSpecification): boolean {
  const id = layer.id.toLowerCase();
  if (id.startsWith('tb-')) {
    return false;
  }
  if (POI_LAYER_PATTERNS.some((pat) => id.includes(pat))) {
    return true;
  }
  const sourceLayer = 'source-layer' in layer ? String(layer['source-layer'] ?? '').toLowerCase() : '';
  return sourceLayer === 'poi' || sourceLayer === 'housenumber';
}

interface BasemapPalette {
  background: string;
  water: string;
  sand: string;
  park: string;
  landuse: string;
  building: string;
  buildingOutline: string;
  aeroway: string;
  boundary: string;
  roadCasing: string;
  motorway: string;
  trunkPrimary: string;
  secondaryTertiary: string;
  minorStreet: string;
  pathTrack: string;
  railway: string;
  placeText: string;
  placeHalo: string;
  roadText: string;
  roadHalo: string;
  waterText: string;
  waterHalo: string;
  otherText: string;
}

const DARK_PALETTE: BasemapPalette = {
  background: '#14212C',
  water: '#0C2231',
  sand: '#2A261C',
  park: '#172E23',
  landuse: '#1A2835',
  building: '#1F303F',
  buildingOutline: '#2C4256',
  aeroway: '#223344',
  boundary: '#4B586E',
  roadCasing: '#0A131C',
  motorway: '#FBBF24',
  trunkPrimary: '#D99B38',
  secondaryTertiary: '#5C7085',
  minorStreet: '#3E5266',
  pathTrack: '#2C3D4F',
  railway: '#3E4C63',
  placeText: '#F0F5FA',
  placeHalo: '#0B1420',
  roadText: '#CBD5E1',
  roadHalo: '#0B1420',
  waterText: '#7DD3FC',
  waterHalo: '#0C2231',
  otherText: '#8FA2B7',
};

interface LayerStylePatch {
  paint: Record<string, unknown>;
  layout: Record<string, unknown>;
}

const DARK_PATCHABLE_PAINT_PROPS = [
  'background-color',
  'fill-color',
  'fill-outline-color',
  'fill-extrusion-color',
  'fill-extrusion-opacity',
  'line-color',
  'line-opacity',
  'text-color',
  'text-halo-color',
  'text-halo-width',
] as const;

type OriginalPaintSnapshot = Record<string, Record<string, unknown>>;
const originalPaintByMap = new WeakMap<MapLibreMap, OriginalPaintSnapshot>();

function computeLayerStylePatch(layer: LayerSpecification, theme: MapTheme): LayerStylePatch {
  const id = layer.id.toLowerCase();
  const sourceLayer =
    'source-layer' in layer ? String(layer['source-layer'] ?? '').toLowerCase() : '';
  const paint: Record<string, unknown> = {};
  const layout: Record<string, unknown> = {};
  const existingPaint =
    'paint' in layer && layer.paint ? (layer.paint as Record<string, unknown>) : {};
  const existingLayout =
    'layout' in layer && layer.layout ? (layer.layout as Record<string, unknown>) : {};

  if (layer.type === 'symbol' && 'icon-optional' in existingLayout) {
    layout['icon-optional'] = true;
  }

  // In light mode keep normal basemap land/water/park/building colors,
  // while boosting road & road-casing contrast so streets remain clearly readable.
  if (theme === 'light') {
    if (layer.type === 'line') {
      const isCasing = id.includes('casing') || id.includes('border') || id.includes('outline');
      const isTunnel = id.includes('tunnel');
      const isRoadLike =
        sourceLayer === 'transportation' ||
        id.includes('road') ||
        id.includes('highway') ||
        id.includes('street') ||
        id.includes('bridge') ||
        id.includes('tunnel') ||
        id.includes('motorway') ||
        id.includes('trunk') ||
        id.includes('primary') ||
        id.includes('secondary') ||
        id.includes('tertiary') ||
        id.includes('minor') ||
        id.includes('service') ||
        id.includes('link');

      if (isRoadLike && !id.includes('waterway') && sourceLayer !== 'waterway' && sourceLayer !== 'water') {
        if (isCasing) {
          paint['line-color'] = '#7C8A9E';
          if ('line-opacity' in existingPaint) {
            paint['line-opacity'] = isTunnel ? 0.65 : 1;
          }
        } else if (id.includes('motorway')) {
          paint['line-color'] = '#F59E0B';
          if ('line-opacity' in existingPaint) {
            paint['line-opacity'] = isTunnel ? 0.75 : 1;
          }
        } else if (id.includes('trunk') || id.includes('primary') || id.includes('major_inner')) {
          paint['line-color'] = '#FBBF24';
          if ('line-opacity' in existingPaint) {
            paint['line-opacity'] = isTunnel ? 0.75 : 1;
          }
        } else if (id.includes('path') || id.includes('track') || id.includes('footway') || id.includes('cycleway')) {
          paint['line-color'] = '#94A3B8';
        } else {
          paint['line-color'] = '#FFFFFF';
          if ('line-opacity' in existingPaint) {
            paint['line-opacity'] = isTunnel ? 0.7 : 1;
          }
        }
      }
    } else if (
      layer.type === 'symbol' &&
      (sourceLayer === 'transportation_name' || id.includes('road') || id.includes('highway'))
    ) {
      paint['text-color'] = '#1E293B';
      paint['text-halo-color'] = '#FFFFFF';
      paint['text-halo-width'] = 1.6;
    }
    return { paint, layout };
  }

  const palette = DARK_PALETTE;

  if (layer.type === 'background') {
    paint['background-color'] = palette.background;
  } else if (layer.type === 'fill') {
    if (id.includes('water') || sourceLayer === 'water') {
      paint['fill-color'] = palette.water;
    } else if (id.includes('sand') || id.includes('beach')) {
      paint['fill-color'] = palette.sand;
    } else if (
      id.includes('park') ||
      id.includes('forest') ||
      id.includes('wood') ||
      id.includes('grass') ||
      id.includes('green') ||
      id.includes('garden') ||
      sourceLayer === 'park'
    ) {
      paint['fill-color'] = palette.park;
    } else if (id.includes('building') || sourceLayer === 'building') {
      paint['fill-color'] = palette.building;
      if ('fill-outline-color' in existingPaint) {
        paint['fill-outline-color'] = palette.buildingOutline;
      }
    } else if (id.includes('aeroway') || sourceLayer === 'aeroway') {
      paint['fill-color'] = palette.aeroway;
    } else if (
      id.includes('residential') ||
      id.includes('commercial') ||
      id.includes('industrial') ||
      id.includes('urban') ||
      id.includes('landuse') ||
      id.includes('landcover') ||
      sourceLayer === 'landuse' ||
      sourceLayer === 'landcover'
    ) {
      paint['fill-color'] = palette.landuse;
    }
  } else if (layer.type === 'fill-extrusion' && (id.includes('building') || sourceLayer === 'building')) {
    paint['fill-extrusion-color'] = palette.building;
    paint['fill-extrusion-opacity'] = 0.75;
  } else if (layer.type === 'line') {
    const isCasing = id.includes('casing') || id.includes('border') || id.includes('outline');
    const isTunnel = id.includes('tunnel');
    const isRoadLike =
      sourceLayer === 'transportation' ||
      id.includes('road') ||
      id.includes('highway') ||
      id.includes('street') ||
      id.includes('bridge') ||
      id.includes('tunnel') ||
      id.includes('motorway') ||
      id.includes('trunk') ||
      id.includes('primary') ||
      id.includes('secondary') ||
      id.includes('tertiary') ||
      id.includes('minor') ||
      id.includes('service') ||
      id.includes('link');

    if (id.includes('waterway') || sourceLayer === 'waterway' || sourceLayer === 'water') {
      paint['line-color'] = palette.water;
    } else if (id.includes('boundary') || sourceLayer === 'boundary') {
      paint['line-color'] = palette.boundary;
    } else if (id.includes('rail')) {
      paint['line-color'] = palette.railway;
    } else if (id.includes('aeroway') || sourceLayer === 'aeroway') {
      paint['line-color'] = palette.boundary;
    } else if (isCasing && isRoadLike) {
      paint['line-color'] = palette.roadCasing;
      if ('line-opacity' in existingPaint) {
        paint['line-opacity'] = isTunnel ? 0.65 : 1;
      }
    } else if (id.includes('motorway') && !isCasing) {
      paint['line-color'] = palette.motorway;
      if ('line-opacity' in existingPaint) {
        paint['line-opacity'] = isTunnel ? 0.75 : 1;
      }
    } else if (
      (id.includes('trunk') || id.includes('primary') || id.includes('major_inner')) &&
      !isCasing
    ) {
      paint['line-color'] = palette.trunkPrimary;
      if ('line-opacity' in existingPaint) {
        paint['line-opacity'] = isTunnel ? 0.75 : 1;
      }
    } else if (
      (id.includes('secondary') || id.includes('tertiary') || id.includes('major')) &&
      !isCasing
    ) {
      paint['line-color'] = palette.secondaryTertiary;
      if ('line-opacity' in existingPaint) {
        paint['line-opacity'] = isTunnel ? 0.7 : 1;
      }
    } else if (id.includes('path') || id.includes('track') || id.includes('footway') || id.includes('cycleway')) {
      paint['line-color'] = palette.pathTrack;
    } else if (isRoadLike && !isCasing) {
      paint['line-color'] = palette.minorStreet;
      if ('line-opacity' in existingPaint) {
        paint['line-opacity'] = isTunnel ? 0.65 : 1;
      }
    }
  } else if (layer.type === 'symbol') {
    if (
      sourceLayer === 'place' ||
      id.includes('place') ||
      id.includes('city') ||
      id.includes('town') ||
      id.includes('village') ||
      id.includes('country') ||
      id.includes('state')
    ) {
      paint['text-color'] = palette.placeText;
      paint['text-halo-color'] = palette.placeHalo;
      paint['text-halo-width'] = 1.8;
    } else if (
      sourceLayer === 'transportation_name' ||
      id.includes('road') ||
      id.includes('highway')
    ) {
      paint['text-color'] = palette.roadText;
      paint['text-halo-color'] = palette.roadHalo;
      paint['text-halo-width'] = 1.5;
    } else if (sourceLayer === 'water_name' || id.includes('water') || id.includes('ocean') || id.includes('sea')) {
      paint['text-color'] = palette.waterText;
      paint['text-halo-color'] = palette.waterHalo;
      paint['text-halo-width'] = 1.5;
    } else {
      paint['text-color'] = palette.otherText;
      paint['text-halo-color'] = palette.placeHalo;
      paint['text-halo-width'] = 1.4;
    }
  }

  return { paint, layout };
}

/**
 * Pure StyleSpecification transformer removing third-party OSM POI clutter
 * while keeping normal basemap colors in light mode and high-contrast dark styling in dark mode.
 */
export function cleanBasemapStyle(
  style: StyleSpecification,
  theme: MapTheme = 'light',
): StyleSpecification {
  if (!style || !Array.isArray(style.layers)) {
    return style;
  }

  return {
    ...style,
    layers: style.layers
      .filter((layer) => !isThirdPartyPoiLayer(layer))
      .map((layer) => {
        const patch = computeLayerStylePatch(layer, theme);
        const hasPaint = Object.keys(patch.paint).length > 0;
        const hasLayout = Object.keys(patch.layout).length > 0;
        if (!hasPaint && !hasLayout) return layer;
        return {
          ...layer,
          ...(hasPaint && 'paint' in layer
            ? { paint: { ...(layer.paint as Record<string, unknown>), ...patch.paint } }
            : {}),
          ...(hasLayout && 'layout' in layer
            ? { layout: { ...(layer.layout as Record<string, unknown>), ...patch.layout } }
            : {}),
        } as LayerSpecification;
      }),
  };
}

function getOrCaptureOriginalPaint(
  map: MapLibreMap,
  layers: LayerSpecification[],
): OriginalPaintSnapshot {
  const cached = originalPaintByMap.get(map);
  if (cached) return cached;

  const snapshot: OriginalPaintSnapshot = {};
  for (const layer of layers) {
    if (layer.id.startsWith('tb-') || isThirdPartyPoiLayer(layer)) continue;
    const savedProps: Record<string, unknown> = {};
    const existingPaint =
      'paint' in layer && layer.paint ? (layer.paint as Record<string, unknown>) : {};
    for (const prop of DARK_PATCHABLE_PAINT_PROPS) {
      if (prop in existingPaint) {
        savedProps[prop] = existingPaint[prop];
      }
    }
    snapshot[layer.id] = savedProps;
  }
  originalPaintByMap.set(map, snapshot);
  return snapshot;
}

/**
 * Applies POI clutter removal and either restores normal basemap colors (light)
 * or applies the high-contrast dark basemap palette (dark) in-place without reloading tiles.
 */
export function applyCleanBasemapToMap(
  map: MapLibreMap,
  theme: MapTheme = 'light',
  rawBaseStyle?: StyleSpecification | null,
): void {
  const style = map.getStyle();
  if (!style || !Array.isArray(style.layers)) return;

  const sourceLayers = rawBaseStyle?.layers ?? style.layers;
  const originalSnapshot = getOrCaptureOriginalPaint(map, sourceLayers);

  for (const layer of style.layers) {
    if (layer.id.startsWith('tb-') || !map.getLayer(layer.id)) continue;

    if (isThirdPartyPoiLayer(layer)) {
      try {
        map.setLayoutProperty(layer.id, 'visibility', 'none');
      } catch {
        // Ignore unsupported layout mutation
      }
      continue;
    }

    const patch = computeLayerStylePatch(layer, theme);
    if (theme === 'light') {
      const darkPatch = computeLayerStylePatch(layer, 'dark');
      const originalProps = originalSnapshot[layer.id] ?? {};
      for (const prop of Object.keys(darkPatch.paint)) {
        if (prop in patch.paint) continue;
        try {
          map.setPaintProperty(layer.id, prop, prop in originalProps ? originalProps[prop] : undefined);
        } catch {
          // Ignore unsupported paint reset
        }
      }
    }
    for (const [prop, value] of Object.entries(patch.paint)) {
      try {
        map.setPaintProperty(layer.id, prop, value);
      } catch {
        // Ignore layers whose paint spec rejects a property override
      }
    }
    for (const [prop, value] of Object.entries(patch.layout)) {
      try {
        map.setLayoutProperty(layer.id, prop, value);
      } catch {
        // Ignore unsupported layout override
      }
    }
  }
}
