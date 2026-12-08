"use client";

import { useEffect, useRef } from "react";
import type LType from "leaflet";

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
  drivers?: MapDriverMarker[];
  rides?: MapRideMarker[];
  draggablePickup?: boolean;
  onPickupDragEnd?: (lat: number, lng: number) => void;
  onMapClick?: (lat: number, lng: number) => void;
  className?: string;
}

export default function MapView({
  center,
  zoom = 14,
  pickup,
  drop,
  polyline,
  drivers = [],
  rides = [],
  draggablePickup = false,
  onPickupDragEnd,
  onMapClick,
  className = "h-64 w-full rounded-2xl overflow-hidden border border-slate-200",
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerGroupRef = useRef<LType.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const onPickupDragEndRef = useRef(onPickupDragEnd);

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

      const group = L.layerGroup().addTo(map);
      map.on("click", (e: LType.LeafletMouseEvent) => {
        onMapClickRef.current?.(e.latlng.lat, e.latlng.lng);
      });

      mapRef.current = map;
      layerGroupRef.current = group;
      renderLayers(L, map, group);
    }

    function renderLayers(
      L: typeof LType,
      map: LType.Map,
      group: LType.LayerGroup
    ) {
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
        marker.bindTooltip("Pickup (drag to adjust)", { direction: "top" });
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
          opacity: 0.8,
          dashArray: "8 6",
        }).addTo(group);
      }

      for (const d of drivers) {
        boundsPoints.push([d.lat, d.lng]);
        const bg = d.duty_status === "ON_DUTY" ? "#FACC15" : "#94A3B8";
        const autoIcon = L.divIcon({
          className: "custom-auto-pin",
          html: `<div style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;background:${bg};color:#0f172a;font-size:15px;border:2px solid #0f172a;box-shadow:0 2px 6px rgba(0,0,0,0.25);">🛺</div>`,
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        });
        L.marker([d.lat, d.lng], { icon: autoIcon })
          .addTo(group)
          .bindPopup(
            `<strong>${d.name}</strong><br/>${d.auto_number}<br/>${d.duty_status}${
              d.wallet_points != null ? ` • ${d.wallet_points} pts` : ""
            }`
          );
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

      if (pickup && drop) {
        map.fitBounds(L.latLngBounds([pickup, drop]), { padding: [45, 45] });
      } else if (boundsPoints.length > 1) {
        map.fitBounds(L.latLngBounds(boundsPoints), {
          padding: [40, 40],
          maxZoom: 15,
        });
      }
    }

    initMap();

    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        layerGroupRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = layerGroupRef.current;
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
      marker.bindTooltip("Pickup (drag to adjust)", { direction: "top" });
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
        opacity: 0.8,
        dashArray: "8 6",
      }).addTo(group);
    }

    for (const d of drivers) {
      boundsPoints.push([d.lat, d.lng]);
      const bg = d.duty_status === "ON_DUTY" ? "#FACC15" : "#94A3B8";
      const autoIcon = L.divIcon({
        className: "custom-auto-pin",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;background:${bg};color:#0f172a;font-size:15px;border:2px solid #0f172a;box-shadow:0 2px 6px rgba(0,0,0,0.25);">🛺</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      L.marker([d.lat, d.lng], { icon: autoIcon })
        .addTo(group)
        .bindPopup(
          `<strong>${d.name}</strong><br/>${d.auto_number}<br/>${d.duty_status}${
            d.wallet_points != null ? ` • ${d.wallet_points} pts` : ""
          }`
        );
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

    if (pickup && drop) {
      map.fitBounds(L.latLngBounds([pickup, drop]), { padding: [45, 45] });
    } else if (pickup) {
      map.setView(pickup, zoom);
    } else if (boundsPoints.length > 1) {
      map.fitBounds(L.latLngBounds(boundsPoints), {
        padding: [40, 40],
        maxZoom: 15,
      });
    }
  }, [pickup, drop, polyline, drivers, rides, draggablePickup, zoom]);

  return (
    <div className={className} style={{ minHeight: "220px" }}>
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
