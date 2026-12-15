"use client";

import { useEffect, useRef, useState } from "react";
import type LType from "leaflet";
import { haversineDistanceKm } from "@/lib/geo";

export interface MapDriverMarker {
  id: string;
  name: string;
  auto_number: string;
  lat: number;
  lng: number;
  duty_status: "ON_DUTY" | "OFF_DUTY";
  wallet_points?: number;
}

export interface MapRideMarker {
  id: string;
  pickup_lat: number;
  pickup_lng: number;
  drop_lat: number;
  drop_lng: number;
  status: string;
  customer_name: string;
}

interface MapViewProps {
  center: [number, number];
  zoom?: number;
  pickup?: [number, number] | null;
  drop?: [number, number] | null;
  polyline?: [number, number][];
  approachLine?: [number, number][];
  drivers?: MapDriverMarker[];
  highlightedDriverId?: string | null;
  rides?: MapRideMarker[];
  draggablePickup?: boolean;
  fitKey?: string | number;
  onPickupDragEnd?: (lat: number, lng: number) => void;
  onMapClick?: (lat: number, lng: number) => void;
  className?: string;
}

function buildDriverIcon(
  L: typeof LType,
  driver: MapDriverMarker,
  isHighlighted: boolean
): LType.DivIcon {
  if (isHighlighted) {
    return L.divIcon({
      className: "custom-auto-pin-assigned",
      html: `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
        <div style="padding:1px 6px;border-radius:9999px;background:#0F172A;color:#FACC15;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.3);margin-bottom:2px;">${driver.auto_number}</div>
        <div style="display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:9999px;background:#FACC15;color:#0f172a;font-size:18px;border:3px solid #16A34A;box-shadow:0 0 0 4px rgba(22,163,74,0.28),0 4px 10px rgba(0,0,0,0.3);">🛺</div>
      </div>`,
      iconSize: [96, 56],
      iconAnchor: [48, 38],
    });
  }

  const bg = driver.duty_status === "ON_DUTY" ? "#FACC15" : "#94A3B8";
  return L.divIcon({
    className: "custom-auto-pin",
    html: `<div style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;background:${bg};color:#0f172a;font-size:15px;border:2px solid #0f172a;box-shadow:0 2px 6px rgba(0,0,0,0.25);">🛺</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

function buildDriverPopup(
  driver: MapDriverMarker,
  pickup?: [number, number] | null,
  isHighlighted?: boolean
): string {
  const distLine = pickup
    ? `<br/>${haversineDistanceKm(pickup[0], pickup[1], driver.lat, driver.lng).toFixed(2)} km from pickup`
    : "";
  const walletLine =
    driver.wallet_points != null ? ` • ${driver.wallet_points} pts` : "";
  const tag = isHighlighted ? " • <strong>Your Auto</strong>" : "";
  return `<strong>${driver.name}</strong>${tag}<br/>${driver.auto_number}<br/>${driver.duty_status}${walletLine}${distLine}`;
}

export default function MapView({
  center,
  zoom = 14,
  pickup,
  drop,
  polyline,
  approachLine,
  drivers = [],
  highlightedDriverId,
  rides = [],
  draggablePickup = false,
  fitKey,
  onPickupDragEnd,
  onMapClick,
  className = "h-64 w-full rounded-2xl overflow-hidden border border-slate-200",
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const staticLayerRef = useRef<LType.LayerGroup | null>(null);
  const driversLayerRef = useRef<LType.LayerGroup | null>(null);
  const driverMarkersRef = useRef<
    Map<
      string,
      {
        marker: LType.Marker;
        highlighted: boolean;
        duty: "ON_DUTY" | "OFF_DUTY";
      }
    >
  >(new Map());
  const leafletRef = useRef<typeof LType | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const onMapClickRef = useRef(onMapClick);
  const onPickupDragEndRef = useRef(onPickupDragEnd);
  const lastFitSignatureRef = useRef<string>("");

  onMapClickRef.current = onMapClick;
  onPickupDragEndRef.current = onPickupDragEnd;

  useEffect(() => {
    let cancelled = false;

    async function initMap() {
      const L = (await import("leaflet")).default;
      if (cancelled || !containerRef.current || mapRef.current) return;
      leafletRef.current = L;

      const map = L.map(containerRef.current, {
        center,
        zoom,
        zoomControl: true,
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap",
        maxZoom: 19,
      }).addTo(map);

      const staticGroup = L.layerGroup().addTo(map);
      const driversGroup = L.layerGroup().addTo(map);

      map.on("click", (e: LType.LeafletMouseEvent) => {
        onMapClickRef.current?.(e.latlng.lat, e.latlng.lng);
      });

      mapRef.current = map;
      staticLayerRef.current = staticGroup;
      driversLayerRef.current = driversGroup;
      setMapReady(true);
    }

    initMap();

    return () => {
      cancelled = true;
      driverMarkersRef.current.clear();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        staticLayerRef.current = null;
        driversLayerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Render static pins, route polylines, approach lines, and ride pins
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = staticLayerRef.current;
    if (!L || !map || !group) return;

    group.clearLayers();
    const boundsPoints: [number, number][] = [];

    if (pickup) {
      boundsPoints.push(pickup);
      const pickupIcon = L.divIcon({
        className: "custom-pickup-pin",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:9999px;background:#16A34A;color:#fff;font-weight:700;font-size:14px;border:3px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.3);">P</div>`,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });
      const marker = L.marker(pickup, {
        icon: pickupIcon,
        draggable: draggablePickup,
      }).addTo(group);
      marker.bindTooltip(
        draggablePickup ? "Pickup (drag to adjust)" : "Pickup",
        { direction: "top" }
      );
      if (draggablePickup) {
        marker.on("dragend", () => {
          const pos = marker.getLatLng();
          onPickupDragEndRef.current?.(pos.lat, pos.lng);
        });
      }
    }

    if (drop) {
      boundsPoints.push(drop);
      const dropIcon = L.divIcon({
        className: "custom-drop-pin",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:9999px;background:#DC2626;color:#fff;font-weight:700;font-size:14px;border:3px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.3);">D</div>`,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });
      L.marker(drop, { icon: dropIcon })
        .addTo(group)
        .bindTooltip("Destination", { direction: "top" });
    }

    if (polyline && polyline.length >= 2) {
      L.polyline(polyline, {
        color: "#0F172A",
        weight: 4,
        opacity: 0.75,
        dashArray: "8 6",
      }).addTo(group);
    }

    if (approachLine && approachLine.length >= 2) {
      for (const pt of approachLine) {
        boundsPoints.push(pt);
      }
      L.polyline(approachLine, {
        color: "#16A34A",
        weight: 4,
        opacity: 0.9,
        dashArray: "6 6",
      }).addTo(group);
    }

    for (const r of rides) {
      boundsPoints.push([r.pickup_lat, r.pickup_lng]);
      const rideIcon = L.divIcon({
        className: "custom-ride-pin",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:9999px;background:#2563EB;color:#fff;font-size:11px;font-weight:700;border:2px solid #fff;">R</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      L.marker([r.pickup_lat, r.pickup_lng], { icon: rideIcon })
        .addTo(group)
        .bindPopup(`Ride (${r.status})<br/>${r.customer_name}`);
    }

    const fitSignature = JSON.stringify({
      pickup,
      drop,
      fitKey,
      ridesCount: rides.length,
    });
    if (lastFitSignatureRef.current !== fitSignature) {
      lastFitSignatureRef.current = fitSignature;
      if (boundsPoints.length >= 2) {
        map.fitBounds(L.latLngBounds(boundsPoints), {
          padding: [45, 45],
          maxZoom: 15,
        });
      } else if (pickup) {
        map.setView(pickup, zoom);
      }
    }
  }, [
    mapReady,
    pickup,
    drop,
    polyline,
    approachLine,
    rides,
    draggablePickup,
    zoom,
    fitKey,
  ]);

  // Smoothly reconcile driver markers without resetting map pan/zoom
  useEffect(() => {
    const L = leafletRef.current;
    const group = driversLayerRef.current;
    if (!L || !group) return;

    const existing = driverMarkersRef.current;
    const nextIds = new Set(drivers.map((d) => d.id));

    // Remove drivers no longer present
    for (const [id, entry] of existing.entries()) {
      if (!nextIds.has(id)) {
        group.removeLayer(entry.marker);
        existing.delete(id);
      }
    }

    // Add or smoothly move driver markers
    for (const d of drivers) {
      const isHighlighted = highlightedDriverId === d.id;
      const popupHtml = buildDriverPopup(d, pickup, isHighlighted);
      const current = existing.get(d.id);

      if (current) {
        current.marker.setLatLng([d.lat, d.lng]);
        if (
          current.highlighted !== isHighlighted ||
          current.duty !== d.duty_status
        ) {
          current.marker.setIcon(buildDriverIcon(L, d, isHighlighted));
          current.highlighted = isHighlighted;
          current.duty = d.duty_status;
        }
        current.marker.setZIndexOffset(isHighlighted ? 1000 : 0);
        current.marker.setPopupContent(popupHtml);
      } else {
        const marker = L.marker([d.lat, d.lng], {
          icon: buildDriverIcon(L, d, isHighlighted),
          zIndexOffset: isHighlighted ? 1000 : 0,
        })
          .addTo(group)
          .bindPopup(popupHtml);
        existing.set(d.id, {
          marker,
          highlighted: isHighlighted,
          duty: d.duty_status,
        });
      }
    }
  }, [mapReady, drivers, highlightedDriverId, pickup]);

  return (
    <div className={className} style={{ minHeight: "220px" }}>
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
