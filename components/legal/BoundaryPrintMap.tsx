'use client';

import { useMemo } from 'react';
import { collectThumbRings, layoutFieldThumb, type LngLat } from '@/lib/field-thumb';

const MAP_SIZE = 640;

export default function BoundaryPrintMap({
  geometry,
}: {
  geometry: { type?: string; coordinates?: unknown } | null;
}) {
  const layout = useMemo(() => {
    const rings: LngLat[][] = [];
    if (geometry?.coordinates) collectThumbRings(geometry.coordinates, rings);
    return layoutFieldThumb(rings, MAP_SIZE);
  }, [geometry]);

  if (!layout) return null;

  return (
    <div className="legal-map">
      {layout.tiles.map((tile) => (
        <img
          key={tile.url}
          src={tile.url}
          alt=""
          className="legal-map-tile"
          style={{
            left: `${(tile.left / MAP_SIZE) * 100}%`,
            top: `${(tile.top / MAP_SIZE) * 100}%`,
            width: `${(tile.size / MAP_SIZE) * 100}%`,
            height: `${(tile.size / MAP_SIZE) * 100}%`,
          }}
        />
      ))}
      <svg className="legal-map-svg" viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`} preserveAspectRatio="none" aria-hidden>
        <path d={layout.path} fill="rgba(74,122,91,0.28)" stroke="#1a1815" strokeWidth="3" fillRule="evenodd" />
      </svg>
    </div>
  );
}
