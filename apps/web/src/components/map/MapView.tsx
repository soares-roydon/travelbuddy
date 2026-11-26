'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import type { StyleSpecification } from 'maplibre-gl';
import React, { useMemo, useState } from 'react';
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

export const GOA_DEFAULT_CENTER = {
  lat: 15.4909,
  lng: 73.8278,
  zoom: 10.5,
} as const;

const FALLBACK_RASTER_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [
    {
      id: 'osm-tiles',
      type: 'raster',
      source: 'osm',
    },
  ],
};

export interface MapMarkerItem {
  id: string;
  lat: number;
  lng: number;
  kind: 'place' | 'stop' | 'user' | 'start';
  label?: string;
  active?: boolean;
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
  showControls?: boolean;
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
  showControls = false,
  className = '',
  onBoundsChange,
  onMapClick,
}: MapViewProps) {
  const [mapError, setMapError] = useState<string | null>(null);

  const resolvedStyle = useMemo<string | StyleSpecification>(() => {
    if (mapStyle) return mapStyle;
    const envUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL?.trim();
    return envUrl && envUrl.length > 0 ? envUrl : FALLBACK_RASTER_STYLE;
  }, [mapStyle]);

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
    <div className={`relative w-full h-full overflow-hidden bg-[#CDE4F1] ${className}`.trim()}>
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
          onMoveEnd={handleMoveEnd}
          onClick={handleClick}
          onError={() => setMapError('Map failed to initialize')}
          style={{ width: '100%', height: '100%' }}
        >
          {showControls ? <NavigationControl position="bottom-right" showCompass={false} /> : null}

          {routeCollections.completed.features.length > 0 ? (
            <Source id="tb-route-completed" type="geojson" data={routeCollections.completed}>
              <Layer
                id="tb-route-completed-layer"
                type="line"
                paint={{
                  'line-color': '#1E7A5A',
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
                  'line-color': '#1B3A8C',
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
                  'line-color': '#1B3A8C',
                  'line-width': 3,
                  'line-dasharray': [1.5, 2],
                }}
                layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              />
            </Source>
          ) : null}

          {markers.map((marker) => (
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
                      className="tb-pulse absolute w-10 h-10 rounded-full bg-[var(--mango)] opacity-45"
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
                    className={`w-6 h-6 rounded-full ${
                      marker.paused ? 'bg-[var(--ink3)]/20' : 'bg-[var(--azul)]/15'
                    }`}
                    aria-hidden="true"
                  />
                  <span
                    className={`absolute w-3 h-3 rounded-full border-2 border-white ${
                      marker.paused ? 'bg-[var(--ink3)]' : 'bg-[var(--azul)]'
                    }`}
                  />
                </div>
              ) : marker.kind === 'start' ? (
                <div className="relative flex items-center justify-center">
                  <span className="w-6 h-6 rounded-full bg-[var(--azul)]/20" aria-hidden="true" />
                  <span className="absolute w-3 h-3 rounded-full bg-[var(--azul)] border-2 border-white" />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={marker.onClick}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold shadow-sm transition-transform ${
                    marker.active
                      ? 'bg-[var(--azul)] text-white scale-110'
                      : 'bg-white text-[var(--ink)]'
                  }`}
                >
                  {marker.label ?? '•'}
                </button>
              )}
            </Marker>
          ))}
        </Map>
      )}
    </div>
  );
}
