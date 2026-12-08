export type LegalGeometry = {
  type: string;
  coordinates: unknown;
};

export type LegalExportField = {
  name: string;
  legal: string | null;
  acres: number | null;
  latitude: number | null;
  longitude: number | null;
  allocationInPerYear: number | null;
  geometry: LegalGeometry | null;
};

function xml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ringsOf(geometry: LegalGeometry | null): number[][][][] {
  if (!geometry || geometry.type === 'Polygon') {
    const rings = geometry?.type === 'Polygon' ? geometry.coordinates : null;
    return Array.isArray(rings) ? [rings as number[][][]] : [];
  }
  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates as number[][][][];
  }
  return [];
}

function ringText(ring: number[][]): string {
  const closed = ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])
    ? [...ring, ring[0]]
    : ring;
  return closed
    .filter((pair) => Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1]))
    .map((pair) => `${pair[0]},${pair[1]},0`)
    .join(' ');
}

function polygonKml(rings: number[][][]): string {
  if (!rings.length) return '';
  const outer = ringText(rings[0]);
  if (!outer) return '';
  const holes = rings.slice(1).map(ringText).filter(Boolean).map((text) => (
    `<innerBoundaryIs><LinearRing><coordinates>${text}</coordinates></LinearRing></innerBoundaryIs>`
  )).join('');
  return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${outer}</coordinates></LinearRing></outerBoundaryIs>${holes}</Polygon>`;
}

function properties(field: LegalExportField): Record<string, string | number | null> {
  return {
    name: field.name,
    legal: field.legal,
    acres: field.acres,
    latitude: field.latitude,
    longitude: field.longitude,
    allocation_in_per_year: field.allocationInPerYear,
  };
}

export function legalGeoJSON(fields: LegalExportField[]): string {
  const features = fields.flatMap((field) => {
    const polygons = ringsOf(field.geometry);
    if (!polygons.length) return [];
    return [{
      type: 'Feature',
      properties: properties(field),
      geometry: field.geometry,
    }];
  });
  return JSON.stringify({ type: 'FeatureCollection', features });
}

export function legalKml(operationName: string, fields: LegalExportField[]): string {
  const placemarks = fields.flatMap((field) => {
    const polygons = ringsOf(field.geometry).map(polygonKml).filter(Boolean);
    if (!polygons.length) return [];
    const geometry = polygons.length === 1
      ? polygons[0]
      : `<MultiGeometry>${polygons.join('')}</MultiGeometry>`;
    const lines = [
      field.legal,
      field.acres == null ? null : `${field.acres} ac`,
      field.latitude == null || field.longitude == null ? null : `${field.latitude.toFixed(5)}, ${field.longitude.toFixed(5)}`,
      field.allocationInPerYear == null ? null : `${field.allocationInPerYear} in/yr`,
    ].filter((line): line is string => !!line);
    return [`<Placemark><name>${xml(field.name)}</name><description>${xml(lines.join('\n'))}</description>${geometry}</Placemark>`];
  });
  return `<?xml version="1.0" encoding="UTF-8"?>`
    + `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(operationName)}</name>${placemarks.join('')}</Document></kml>`;
}

export function legalDownloadName(operationName: string, extension: 'geojson' | 'kml'): string {
  const base = operationName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'fields';
  return `${base}-boundaries.${extension}`;
}
