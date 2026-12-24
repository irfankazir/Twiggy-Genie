"use client";

import { useEffect, useRef } from "react";
import { ExternalLink, Navigation, Info } from "lucide-react";

export interface MapMarkerPoint {
  lat: number;
  lng: number;
  label: string;
}

interface DeliveryMapProps {
  restaurant: MapMarkerPoint;
  destination?: MapMarkerPoint | null;
  polyline?: [number, number][];
  rider?: { lat: number; lng: number; progress_percent: number; simulated: boolean; label: string } | null;
  distanceKm?: number | null;
  travelMinutes?: number | null;
  routeSource?: string | null;
  notice?: string | null;
  directionsUrl?: string | null;
  heightClass?: string;
}

export function DeliveryMap({
  restaurant,
  destination,
  polyline,
  rider,
  distanceKm,
  travelMinutes,
  routeSource,
  notice,
  directionsUrl,
  heightClass = "h-72",
}: DeliveryMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const layerGroupRef = useRef<import("leaflet").LayerGroup | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function initOrUpdate() {
      const L = (await import("leaflet")).default;

      if (!document.getElementById("leaflet-css-cdn")) {
        const link = document.createElement("link");
        link.id = "leaflet-css-cdn";
        link.rel = "stylesheet";
        link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        document.head.appendChild(link);
      }

      if (cancelled || !containerRef.current) return;

      if (!mapRef.current) {
        const map = L.map(containerRef.current, {
          center: [restaurant.lat, restaurant.lng],
          zoom: 13,
          zoomControl: true,
          scrollWheelZoom: false,
        });
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: "&copy; OpenStreetMap contributors",
          maxZoom: 19,
        }).addTo(map);
        layerGroupRef.current = L.layerGroup().addTo(map);
        mapRef.current = map;
      }

      const map = mapRef.current;
      const group = layerGroupRef.current!;
      group.clearLayers();

      const restIcon = L.divIcon({
        className: "twiggy-pin-rest",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:12px;background:#0B0B0B;color:#D4AF37;font-weight:800;font-size:13px;border:2px solid #D4AF37;box-shadow:0 4px 12px rgba(11,11,11,0.35);">R</div>`,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });

      const destIcon = L.divIcon({
        className: "twiggy-pin-dest",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:999px;background:#D4AF37;color:#0B0B0B;font-weight:800;font-size:12px;border:2px solid #0B0B0B;box-shadow:0 4px 12px rgba(0,0,0,0.2);">H</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });

      const boundsPoints: [number, number][] = [[restaurant.lat, restaurant.lng]];
      L.marker([restaurant.lat, restaurant.lng], { icon: restIcon })
        .bindPopup(`<strong>${restaurant.label}</strong><br/><span style="font-size:11px">Restaurant pickup</span>`)
        .addTo(group);

      if (destination) {
        boundsPoints.push([destination.lat, destination.lng]);
        L.marker([destination.lat, destination.lng], { icon: destIcon })
          .bindPopup(`<strong>Delivery location</strong><br/><span style="font-size:11px">${destination.label}</span>`)
          .addTo(group);
      }

      if (polyline && polyline.length >= 2) {
        const line = L.polyline(polyline, {
          color: "#0B0B0B",
          weight: 4,
          opacity: 0.85,
          dashArray: routeSource === "haversine_fallback" ? "6 8" : undefined,
        }).addTo(group);
        map.fitBounds(line.getBounds(), { padding: [36, 36], maxZoom: 15 });
      } else if (boundsPoints.length >= 2) {
        map.fitBounds(L.latLngBounds(boundsPoints), { padding: [36, 36], maxZoom: 15 });
      } else {
        map.setView([restaurant.lat, restaurant.lng], 14);
      }

      if (rider) {
        const riderIcon = L.divIcon({
          className: "twiggy-pin-rider",
          html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:999px;background:#0B0B0B;color:#D4AF37;font-size:12px;border:2px solid #D4AF37;box-shadow:0 4px 12px rgba(0,0,0,0.3);">🛵</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        L.marker([rider.lat, rider.lng], { icon: riderIcon })
          .bindPopup(`<strong>Simulated rider</strong><br/><span style="font-size:11px">${rider.label}</span>`)
          .addTo(group);
      }
    }

    initOrUpdate();

    return () => {
      cancelled = true;
    };
  }, [restaurant.lat, restaurant.lng, restaurant.label, destination?.lat, destination?.lng, destination?.label, polyline, rider?.lat, rider?.lng, rider?.label, routeSource]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  const gmapsUrl =
    directionsUrl || `https://www.google.com/maps/dir/?api=1&destination=${restaurant.lat},${restaurant.lng}`;

  return (
    <div className="relative z-0 isolate overflow-hidden rounded-3xl border border-line bg-white shadow-soft">
      <div ref={containerRef} className={`relative z-0 w-full bg-cream ${heightClass}`} />

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-cream/60 px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-ink">
          {distanceKm !== null && distanceKm !== undefined && (
            <span className="inline-flex items-center gap-1 font-semibold">
              <Navigation className="h-3.5 w-3.5 text-brand" />
              {distanceKm} km
            </span>
          )}
          {travelMinutes !== null && travelMinutes !== undefined && (
            <span className="text-ink-muted">~{travelMinutes} min travel</span>
          )}
          {routeSource && (
            <span className="rounded-full border border-line bg-white px-2 py-0.5 text-[10px] font-medium text-ink-muted">
              {routeSource === "osrm" ? "OSRM road route" : "Estimated path"}
            </span>
          )}
          {rider?.simulated && (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              Simulated progress
            </span>
          )}
        </div>

        <a
          href={gmapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-full border border-brand/25 bg-white px-3 py-1 text-[11px] font-semibold text-brand transition hover:bg-brand hover:text-white"
        >
          Directions
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {notice && (
        <div className="flex items-center gap-1.5 border-t border-line bg-white px-3.5 py-2 text-[11px] text-ink-muted">
          <Info className="h-3.5 w-3.5 shrink-0 text-brand" />
          <span>{notice}</span>
        </div>
      )}
    </div>
  );
}
