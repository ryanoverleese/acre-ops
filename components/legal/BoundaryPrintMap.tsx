'use client';

import { useMemo, type CSSProperties } from 'react';
import { collectThumbRings, layoutBoundaryFrame, type LngLat } from '@/lib/field-thumb';

export default function BoundaryPrintMap({
  geometry,
}: {
  geometry: { type?: string; coordinates?: unknown } | null;
}) {
  const layout = useMemo(() => {
    const rings: LngLat[][] = [];
    if (geometry?.coordinates) collectThumbRings(geometry.coordinates, rings);
    return layoutBoundaryFrame(rings);
  }, [geometry]);

  if (!layout) return null;

  return (
    <div className="legal-map" style={{ '--legal-aspect': String(layout.width / layout.height) } as CSSProperties}>
      {layout.tiles.map((tile) => (
        <img
          key={tile.url}
          src={tile.url}
          alt=""
          className="legal-map-tile"
          style={{
            left: `${(tile.left / layout.width) * 100}%`,
            top: `${(tile.top / layout.height) * 100}%`,
            width: `${(tile.size / layout.width) * 100}%`,
            height: `${(tile.size / layout.height) * 100}%`,
          }}
        />
      ))}
      <svg className="legal-map-svg" viewBox={`0 0 ${layout.width} ${layout.height}`} preserveAspectRatio="xMidYMid meet" aria-hidden>
        <path d={layout.path} fill="rgba(74,122,91,0.28)" stroke="#1a1815" strokeWidth="3" fillRule="evenodd" />
      </svg>
    </div>
  );
}
