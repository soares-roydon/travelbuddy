'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Map, {
  Layer,
  Marker,
  NavigationControl,
  Source,
  type MapLayerMouseEvent,
  type ViewStateChangeEvent,
} from 'react-map-gl/maplibre';
import { AzulejoTile, type AzulejoTileState } from '@/components/ui/AzulejoTile';
import { Note } from '@/components/ui/Note';
import { useTheme } from '@/lib/theme';
import { CategoryPinBadge, resolveCategoryPinTheme, type CategoryGlyph } from './categoryPins';
import {
  applyCleanBasemapToMap,
  cleanBasemapStyle,
  DEFAULT_VECTOR_STYLE_URL,
  type MapTheme,
} from './mapStyle';

export { cleanBasemapStyle, resolveCategoryPinTheme };

export const GOA_DEFAULT_CENTER = {
  lat: 15.4909,
  lng: 73.8278,
  zoom: 10.5,
} as const;

/** Zoom level at which District/Activity POIs (Tier 2) unlock alongside landmarks */
export const POI_DISTRICT_ZOOM = 11.5;
/** Zoom level at which compact POI category pins promote to full label + rating */
export const POI_PILL_MIN_ZOOM = 12.5;
/** Zoom level at which local dining, nightlife, shopping, and wellness (Tier 3) unlock */
export const POI_NEIGHBORHOOD_ZOOM = 13.5;
/** Zoom level at which street-level density unlocks and collision padding tightens */
export const POI_DENSE_ZOOM = 15;

interface ScreenBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface ZoomPoiPolicy {
  maxCategoryTier: 1 | 2 | 3;
  maxVisible: number;
  maxPromotedLabels: number;
  dotSpacingX: number;
  dotSpacingY: number;
  labelPaddingX: number;
  labelPaddingY: number;
}

function getZoomPoiPolicy(zoom: number): ZoomPoiPolicy {
  if (zoom < POI_DISTRICT_ZOOM) {
    return {
      maxCategoryTier: 1,
      maxVisible: 8,
      maxPromotedLabels: 0,
      dotSpacingX: 34,
      dotSpacingY: 34,
      labelPaddingX: 30,
      labelPaddingY: 15,
    };
  }
  if (zoom < POI_NEIGHBORHOOD_ZOOM) {
    return {
      maxCategoryTier: 2,
      maxVisible: 18,
      maxPromotedLabels: zoom >= POI_PILL_MIN_ZOOM ? 6 : 0,
      dotSpacingX: 30,
      dotSpacingY: 30,
      labelPaddingX: 30,
      labelPaddingY: 15,
    };
  }
  if (zoom < POI_DENSE_ZOOM) {
    return {
      maxCategoryTier: 3,
      maxVisible: 34,
      maxPromotedLabels: 14,
      dotSpacingX: 28,
      dotSpacingY: 28,
      labelPaddingX: 26,
      labelPaddingY: 14,
    };
  }
  return {
    maxCategoryTier: 3,
    maxVisible: 65,
    maxPromotedLabels: 26,
    dotSpacingX: 22,
    dotSpacingY: 22,
    labelPaddingX: 20,
    labelPaddingY: 11,
  };
}

function getCategoryZoomTier(category?: string | null): 1 | 2 | 3 {
  const glyph: CategoryGlyph = resolveCategoryPinTheme(category).glyph;
  switch (glyph) {
    case 'fort':
    case 'museum':
    case 'nature':
    case 'religious':
    case 'pin':
      return 1;
    case 'water':
    case 'adventure':
    case 'entertainment':
      return 2;
    case 'food':
    case 'drink':
    case 'shopping':
    case 'wellness':
      return 3;
  }
}

function hashIdTiebreaker(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 0xffffffff;
}

function projectToWorldPx(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = 256 * 2 ** zoom;
  const x = ((lng + 180) / 360) * scale;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function boxesOverlap(a: ScreenBox, b: ScreenBox): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

/**
 * Google-Maps-style POI zoom gating, prominence sorting, density cap, and
 * bounding-box collision detection. Returns which `place` markers are visible
 * at all and which are promoted to full name + rating labels.
 */
export function selectVisiblePlaceMarkers(
  markers: readonly MapMarkerItem[],
  zoom: number,
  options?: { ignoreCategoryZoomGate?: boolean },
): { visibleIds: Set<string>; promotedIds: Set<string> } {
  const visibleIds = new Set<string>();
  const promotedIds = new Set<string>();
  const placeMarkers = markers.filter((m) => m.kind === 'place');
  if (placeMarkers.length === 0) return { visibleIds, promotedIds };

  const policy = getZoomPoiPolicy(zoom);
  const maxVisible = options?.ignoreCategoryZoomGate
    ? Math.max(policy.maxVisible, zoom < POI_NEIGHBORHOOD_ZOOM ? 24 : policy.maxVisible + 10)
    : policy.maxVisible;

  // Always show and promote the active/selected marker regardless of zoom
  const activeMarkers = placeMarkers.filter((m) => m.active);
  const placedBoxes: ScreenBox[] = [];
  for (const m of activeMarkers) {
    visibleIds.add(m.id);
    promotedIds.add(m.id);
    const pt = projectToWorldPx(m.lat, m.lng, zoom);
    placedBoxes.push({ minX: pt.x - 42, minY: pt.y - 16, maxX: pt.x + 42, maxY: pt.y + 16 });
  }

  // Filter eligible POIs by zoom tier (unless explicitly filtered/searched) and sort by prominence
  const candidates = placeMarkers
    .filter((m) => {
      if (m.active) return false;
      if (options?.ignoreCategoryZoomGate) return true;
      const tier = getCategoryZoomTier(m.category);
      if (tier <= policy.maxCategoryTier) return true;
      // Highly rated destinations (e.g. >= 4.4★) can break into one zoom tier earlier
      return (m.priority ?? 0) >= 440 && tier <= policy.maxCategoryTier + 1;
    })
    .map((m) => {
      const tier = getCategoryZoomTier(m.category);
      const tierBonus = tier === 1 ? 60 : tier === 2 ? 25 : 0;
      const score = (m.priority ?? 0) + tierBonus + hashIdTiebreaker(m.id);
      return { marker: m, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.marker);

  const projected: Record<string, { x: number; y: number }> = {};
  for (const m of candidates) {
    projected[m.id] = projectToWorldPx(m.lat, m.lng, zoom);
  }

  // Pass 1: Place top prominent POI pins with full text + rating label boxes
  let promotedLabelCount = 0;
  if (policy.maxPromotedLabels > 0) {
    for (const m of candidates) {
      if (visibleIds.size >= maxVisible || promotedLabelCount >= policy.maxPromotedLabels) {
        break;
      }
      const pt = projected[m.id]!;
      const labelLen = Math.max(m.name?.length ?? 0, m.label?.length ?? 5);
      const halfW = Math.min(64, Math.max(28, labelLen * 3.8)) + (policy.labelPaddingX - 20);
      const box: ScreenBox = {
        minX: pt.x - halfW,
        minY: pt.y - policy.labelPaddingY,
        maxX: pt.x + halfW,
        maxY: pt.y + policy.labelPaddingY,
      };
      if (!placedBoxes.some((existing) => boxesOverlap(existing, box))) {
        placedBoxes.push(box);
        visibleIds.add(m.id);
        promotedIds.add(m.id);
        promotedLabelCount += 1;
      }
    }
  }

  // Pass 2: Fill remaining non-colliding capacity with compact category icon pins
  const halfDotX = policy.dotSpacingX / 2;
  const halfDotY = policy.dotSpacingY / 2;
  for (const m of candidates) {
    if (visibleIds.size >= maxVisible) break;
    if (visibleIds.has(m.id)) continue;

    const pt = projected[m.id]!;
    const box: ScreenBox = {
      minX: pt.x - halfDotX,
      minY: pt.y - halfDotY,
      maxX: pt.x + halfDotX,
      maxY: pt.y + halfDotY,
    };
    if (!placedBoxes.some((existing) => boxesOverlap(existing, box))) {
      placedBoxes.push(box);
      visibleIds.add(m.id);
    }
  }

  return { visibleIds, promotedIds };
}

/**
 * Selects which `place` markers render as full star/label pills vs compact dots
 * using zoom-tier gating and importance-ordered bounding-box collision culling.
 */
export function selectPromotedPlaceMarkerIds(
  markers: readonly MapMarkerItem[],
  zoom: number,
): Set<string> {
  return selectVisiblePlaceMarkers(markers, zoom).promotedIds;
}

export interface MapMarkerItem {
  id: string;
  lat: number;
  lng: number;
  kind: 'place' | 'stop' | 'user' | 'start';
  name?: string;
  category?: string | null;
  label?: string;
  active?: boolean;
  /** Prominence score used for Google-Maps-style greedy collision culling */
  priority?: number;
  stopNumber?: number;
  stopStatus?: AzulejoTileState;
  paused?: boolean;
  onClick?: () => void;
}

export interface MapRouteLine {
  id: string;
  /** Array of [lng, lat] pairs in GeoJSON order */
  coordinates: [number, number][];
  source: 'road' | 'estimated';
  completed?: boolean;
}

type LineStringFeature = {
  type: 'Feature';
  properties: { id: string; source: 'road' | 'estimated' };
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
};

export interface MapViewProps {
  center?: { lat: number; lng: number };
  zoom?: number;
  markers?: MapMarkerItem[];
  routes?: MapRouteLine[];
  mapStyle?: string | StyleSpecification;
  mapTheme?: MapTheme;
  showControls?: boolean;
  /** Hides the MapLibre / OSM attribution pill when true */
  hideAttribution?: boolean;
  /** When true (e.g. active category filter or search), reveal matching POIs at any zoom */
  ignoreCategoryZoomGate?: boolean;
  className?: string;
  onBoundsChange?: (bbox: string) => void;
  onMapClick?: (coords: { lat: number; lng: number }) => void;
}

/**
 * Reusable MapLibre GL wrapper configured via NEXT_PUBLIC_MAP_STYLE_URL.
 * Renders place rating pills, azulejo stop tiles, user position dots, and
 * road (solid) vs estimated (dashed) route polylines (BR-009, FR-051..058).
 */
export function MapView({
  center = { lat: GOA_DEFAULT_CENTER.lat, lng: GOA_DEFAULT_CENTER.lng },
  zoom = GOA_DEFAULT_CENTER.zoom,
  markers = [],
  routes = [],
  mapStyle,
  mapTheme,
  showControls = false,
  hideAttribution = false,
  ignoreCategoryZoomGate = false,
  className = '',
  onBoundsChange,
  onMapClick,
}: MapViewProps) {
  const resolvedStyle = useMemo<string | StyleSpecification>(() => {
    if (mapStyle) return mapStyle;
    const envUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL?.trim();
    return envUrl && envUrl.length > 0 ? envUrl : DEFAULT_VECTOR_STYLE_URL;
  }, [mapStyle]);

  const { resolvedTheme } = useTheme();
  const activeMapTheme: MapTheme = mapTheme ?? resolvedTheme;
  const activeMapThemeRef = useRef<MapTheme>(activeMapTheme);
  activeMapThemeRef.current = activeMapTheme;
  const rawBaseStyleRef = useRef<StyleSpecification | null>(null);
  const styleAppliedThemeRef = useRef<MapTheme | null>(null);
  const mapInstanceRef = useRef<MapLibreMap | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [styleReady, setStyleReady] = useState(typeof resolvedStyle !== 'string');
  const [mapError, setMapError] = useState<string | null>(null);
  const [currentZoom, setCurrentZoom] = useState<number>(zoom);

  useEffect(() => {
    setCurrentZoom(zoom);
  }, [zoom]);

  useEffect(() => {
    if ((mapLoaded || styleReady) && mapInstanceRef.current) {
      styleAppliedThemeRef.current = activeMapTheme;
      applyCleanBasemapToMap(mapInstanceRef.current, activeMapTheme, rawBaseStyleRef.current);
    }
  }, [mapLoaded, styleReady, activeMapTheme]);

  const { visibleIds: visiblePlaceIds, promotedIds: promotedPlaceIds } = useMemo(
    () => selectVisiblePlaceMarkers(markers, currentZoom, { ignoreCategoryZoomGate }),
    [markers, currentZoom, ignoreCategoryZoomGate],
  );

  const routeCollections = useMemo(() => {
    const completedFeatures: LineStringFeature[] = [];
    const roadFeatures: LineStringFeature[] = [];
    const estimatedFeatures: LineStringFeature[] = [];

    for (const route of routes) {
      if (route.coordinates.length < 2) continue;
      const feature: LineStringFeature = {
        type: 'Feature',
        properties: { id: route.id, source: route.source },
        geometry: {
          type: 'LineString',
          coordinates: route.coordinates,
        },
      };
      if (route.completed) {
        completedFeatures.push(feature);
      } else if (route.source === 'estimated') {
        estimatedFeatures.push(feature);
      } else {
        roadFeatures.push(feature);
      }
    }

    return {
      completed: { type: 'FeatureCollection' as const, features: completedFeatures },
      road: { type: 'FeatureCollection' as const, features: roadFeatures },
      estimated: { type: 'FeatureCollection' as const, features: estimatedFeatures },
    };
  }, [routes]);

  const handleMoveEnd = (evt: ViewStateChangeEvent) => {
    setCurrentZoom(evt.viewState.zoom);
    if (!onBoundsChange) return;
    const bounds = evt.target.getBounds();
    if (!bounds) return;
    const bbox = [
      bounds.getWest().toFixed(6),
      bounds.getSouth().toFixed(6),
      bounds.getEast().toFixed(6),
      bounds.getNorth().toFixed(6),
    ].join(',');
    onBoundsChange(bbox);
  };

  const handleClick = (evt: MapLayerMouseEvent) => {
    if (!onMapClick) return;
    onMapClick({ lat: evt.lngLat.lat, lng: evt.lngLat.lng });
  };

  return (
    <div className={`relative w-full h-full overflow-hidden bg-[var(--sea)] ${className}`.trim()}>
      {mapError ? (
        <div className="p-4 h-full flex items-center justify-center">
          <Note variant="warn">
            Map tiles could not load right now. You can still browse places and manage your stops.
          </Note>
        </div>
      ) : (
        <Map
          initialViewState={{
            latitude: center.lat,
            longitude: center.lng,
            zoom,
          }}
          mapStyle={resolvedStyle}
          attributionControl={hideAttribution ? false : undefined}
          onStyleData={(evt) => {
            const map = evt.target;
            mapInstanceRef.current = map;
            if (!rawBaseStyleRef.current) {
              try {
                const loadedStyle = map.getStyle();
                if (loadedStyle?.layers?.length) {
                  rawBaseStyleRef.current = loadedStyle;
                }
              } catch {
                // Ignore style read before style finishes parsing
              }
            }
            const themeToApply = activeMapThemeRef.current;
            if (styleAppliedThemeRef.current !== themeToApply) {
              styleAppliedThemeRef.current = themeToApply;
              applyCleanBasemapToMap(map, themeToApply, rawBaseStyleRef.current);
            }
            setStyleReady(true);
          }}
          onLoad={(evt) => {
            mapInstanceRef.current = evt.target;
            setMapLoaded(true);
            setStyleReady(true);
            styleAppliedThemeRef.current = activeMapThemeRef.current;
            applyCleanBasemapToMap(evt.target, activeMapThemeRef.current, rawBaseStyleRef.current);
          }}
          onZoom={(evt) => setCurrentZoom(evt.viewState.zoom)}
          onMoveEnd={handleMoveEnd}
          onClick={handleClick}
          onError={() => {
            if (!mapLoaded) {
              setMapError('Map failed to initialize');
            }
          }}
          style={{
            width: '100%',
            height: '100%',
            opacity: styleReady || typeof resolvedStyle !== 'string' ? 1 : 0,
            transition: 'opacity 120ms ease-out',
          }}
        >
          {showControls ? <NavigationControl position="bottom-right" showCompass={false} /> : null}

          {routeCollections.completed.features.length > 0 ? (
            <Source id="tb-route-completed" type="geojson" data={routeCollections.completed}>
              <Layer
                id="tb-route-completed-layer"
                type="line"
                paint={{
                  'line-color': activeMapTheme === 'dark' ? '#22c55e' : '#16a34a',
                  'line-width': 3.5,
                }}
                layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              />
            </Source>
          ) : null}

          {routeCollections.road.features.length > 0 ? (
            <Source id="tb-route-road" type="geojson" data={routeCollections.road}>
              <Layer
                id="tb-route-road-layer"
                type="line"
                paint={{
                  'line-color': activeMapTheme === 'dark' ? '#f5f5f5' : '#0a0a0a',
                  'line-width': 3.5,
                }}
                layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              />
            </Source>
          ) : null}

          {routeCollections.estimated.features.length > 0 ? (
            <Source id="tb-route-estimated" type="geojson" data={routeCollections.estimated}>
              <Layer
                id="tb-route-estimated-layer"
                type="line"
                paint={{
                  'line-color': activeMapTheme === 'dark' ? '#a3a3a3' : '#525252',
                  'line-width': 2.5,
                  'line-dasharray': [2, 2],
                }}
                layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              />
            </Source>
          ) : null}

          {markers
            .filter((marker) => marker.kind !== 'place' || visiblePlaceIds.has(marker.id))
            .map((marker) => (
            <Marker
              key={marker.id}
              longitude={marker.lng}
              latitude={marker.lat}
              anchor="center"
              onClick={(e) => {
                if (marker.onClick) {
                  e.originalEvent.stopPropagation();
                  marker.onClick();
                }
              }}
            >
              {marker.kind === 'stop' ? (
                <div className="relative flex items-center justify-center">
                  {marker.stopStatus === 'current' ? (
                    <span
                      className="tb-pulse absolute w-9 h-9 rounded-full bg-[var(--tx)] opacity-25"
                      aria-hidden="true"
                    />
                  ) : null}
                  <AzulejoTile
                    position={marker.stopNumber ?? 1}
                    state={marker.stopStatus ?? 'upcoming'}
                    size="sm"
                  />
                </div>
              ) : marker.kind === 'user' ? (
                <div className="relative flex items-center justify-center">
                  <span
                    className={`w-[14px] h-[14px] rounded-full border-[3px] border-white ${
                      marker.paused
                        ? 'bg-[var(--mu)] shadow-[0_0_0_6px_rgba(115,115,115,0.2)]'
                        : 'bg-[#2563eb] shadow-[0_0_0_8px_#2563eb33]'
                    }`}
                  />
                </div>
              ) : marker.kind === 'start' ? (
                <div className="relative flex items-center justify-center">
                  <span className="w-[14px] h-[14px] rounded-full bg-[#2563eb] border-[2.5px] border-white shadow-[0_0_0_8px_#2563eb26]" />
                </div>
              ) : promotedPlaceIds.has(marker.id) ? (
                marker.active ? (
                  <button
                    type="button"
                    data-marker-mode="pill"
                    aria-label={marker.label ?? marker.name ?? 'Place marker'}
                    onClick={marker.onClick}
                    className="relative inline-flex items-center gap-1.5 pl-1 pr-2.5 py-0.5 rounded-full text-[11px] font-semibold max-w-[170px] bg-[var(--bg)] text-[var(--tx)] border border-[var(--line)] scale-110 shadow-[0_2px_8px_rgba(0,0,0,0.22)] transition-transform"
                  >
                    <CategoryPinBadge category={marker.category} size="sm" active />
                    {marker.label?.startsWith('★ ') ? (
                      <>
                        <span aria-hidden="true" className="text-[#f59e0b]">
                          ★
                        </span>
                        <span className="tn">{marker.label.slice(2)}</span>
                        {marker.name ? (
                          <span className="truncate font-medium text-[var(--mu)]">
                            · {marker.name}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="truncate">{marker.name ?? marker.label ?? '•'}</span>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    data-marker-mode="pill"
                    aria-label={marker.label ?? marker.name ?? 'Place marker'}
                    onClick={marker.onClick}
                    className="group relative inline-flex items-center gap-1.5 text-left focus-visible:outline-none"
                  >
                    <CategoryPinBadge category={marker.category} size="md" />
                    <span
                      className={`flex flex-col leading-tight max-w-[116px] ${
                        activeMapTheme === 'dark'
                          ? '[text-shadow:0_1px_3px_#090b0f,0_-1px_3px_#090b0f,1px_0_3px_#090b0f,-1px_0_3px_#090b0f]'
                          : '[text-shadow:0_1px_2px_#fff,0_-1px_2px_#fff,1px_0_2px_#fff,-1px_0_2px_#fff]'
                      }`}
                    >
                      {marker.name ? (
                        <span
                          className={`text-[11px] font-semibold truncate ${
                            activeMapTheme === 'dark' ? 'text-[#f8fafc]' : 'text-[#0a0a0a]'
                          }`}
                        >
                          {marker.name}
                        </span>
                      ) : null}
                      {marker.label?.startsWith('★ ') ? (
                        <span
                          className={`inline-flex items-center gap-0.5 text-[10.5px] font-semibold tn ${
                            activeMapTheme === 'dark' ? 'text-[#e2e8f0]' : 'text-[#0a0a0a]'
                          }`}
                        >
                          <span aria-hidden="true" className="text-[#f59e0b]">
                            ★
                          </span>
                          <span>{marker.label.slice(2)}</span>
                        </span>
                      ) : !marker.name ? (
                        <span
                          className={`text-[11px] font-semibold truncate ${
                            activeMapTheme === 'dark' ? 'text-[#f8fafc]' : 'text-[#0a0a0a]'
                          }`}
                        >
                          {marker.label ?? '•'}
                        </span>
                      ) : null}
                    </span>
                  </button>
                )
              ) : (
                <button
                  type="button"
                  data-marker-mode="dot"
                  aria-label={marker.label ?? marker.name ?? 'Place marker'}
                  onClick={marker.onClick}
                  className="group p-2 -m-2 grid place-items-center focus-visible:outline-none"
                >
                  <span className="transition-transform group-hover:scale-125 group-focus-visible:ring-2 group-focus-visible:ring-[var(--tx)] rounded-full">
                    <CategoryPinBadge
                      category={marker.category}
                      size={currentZoom >= 10.2 ? 'sm' : 'xs'}
                    />
                  </span>
                </button>
              )}
            </Marker>
          ))}
        </Map>
      )}
    </div>
  );
}
