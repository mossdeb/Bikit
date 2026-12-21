"use client";

import { useEffect, useState } from "react";

/**
 * A group of tracks' heading in the Paddock (by request, 2026-12-21): the
 * council its tracks sit in — "São Brás de Alportel", "Loulé" — asked of
 * OpenStreetMap's Nominatim at the group's middle, in the reader's
 * language, once per browser tab (sessionStorage), as the session's place
 * name is. Until it answers, or when it cannot, the name the tracks' own
 * names give, else the coordinates.
 */
export function ProTrackPlace({
  lat,
  lon,
  locale,
  fallback,
}: {
  lat: number;
  lon: number;
  locale: string;
  fallback: string;
}) {
  const key = `bikit.trackPlace.${lat.toFixed(3)},${lon.toFixed(3)}.${locale}`;
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    const cached = sessionStorage.getItem(key);
    if (cached != null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the tab's cache
      setName(cached || null);
      return;
    }
    const ctrl = new AbortController();
    fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=jsonv2&zoom=10&accept-language=${locale}`,
      { signal: ctrl.signal },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const a = json?.address ?? {};
        const area: string =
          a.city ?? a.municipality ?? a.town ?? a.county ?? "";
        sessionStorage.setItem(key, area);
        setName(area || null);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [key, lat, lon, locale]);
  return <>{name ?? fallback}</>;
}
