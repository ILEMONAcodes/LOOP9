"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";

export interface ProjectLeafletMapProps {
  latitude?: number | string | null;
  longitude?: number | string | null;
  radius?: number | string;
  readOnly?: boolean;
  height?: number | string;
  className?: string;
  onChange?: (latitude: number, longitude: number, address?: string) => void;
  onAddressResolved?: (address: string) => void;
  searchPlaceholder?: string;
}

export function ProjectLeafletMap({
  latitude,
  longitude,
  radius = 100,
  readOnly = false,
  height = 320,
  className = "",
  onChange,
  onAddressResolved,
  searchPlaceholder = "Search address or city on map...",
}: ProjectLeafletMapProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const numLat = latitude !== "" && latitude != null ? Number(latitude) : null;
  const numLng = longitude !== "" && longitude != null ? Number(longitude) : null;
  const numRadius = Number(radius) || 100;
  const hasCoords = numLat !== null && numLng !== null && !Number.isNaN(numLat) && !Number.isNaN(numLng);

  // Default fallback center: Berlin (52.5200, 13.4050) if no coords
  const centerLat = hasCoords ? numLat! : 52.52;
  const centerLng = hasCoords ? numLng! : 13.405;
  const zoom = hasCoords ? 16 : 11;

  // Listen for coords messages from the iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === "leaflet_coords_changed" && !readOnly) {
        const lat = Number(Number(event.data.lat).toFixed(7));
        const lng = Number(Number(event.data.lng).toFixed(7));
        onChange?.(lat, lng);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onChange, readOnly]);

  // Push updates to iframe when props change
  useEffect(() => {
    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        {
          type: "update_map",
          hasCoords,
          lat: hasCoords ? numLat : centerLat,
          lng: hasCoords ? numLng : centerLng,
          radius: numRadius,
          readOnly,
          zoom: hasCoords ? 16 : 11,
        },
        "*"
      );
    }
  }, [numLat, numLng, numRadius, hasCoords, readOnly, centerLat, centerLng]);

  // Address search via OpenStreetMap Nominatim
  const handleSearch = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const q = searchQuery.trim();
      if (!q) return;

      setSearching(true);
      setSearchError(null);
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
            q
          )}&limit=1`,
          {
            headers: {
              Accept: "application/json",
            },
          }
        );
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          const item = data[0];
          const newLat = Number(Number(item.lat).toFixed(7));
          const newLng = Number(Number(item.lon).toFixed(7));
          onChange?.(newLat, newLng, item.display_name);
          if (onAddressResolved && item.display_name) {
            onAddressResolved(item.display_name);
          }
        } else {
          setSearchError("No location found for this address.");
        }
      } catch {
        setSearchError("Address search failed. Please check network.");
      } finally {
        setSearching(false);
      }
    },
    [searchQuery, onChange, onAddressResolved]
  );

  // Quick Locate Me
  const handleLocateMe = useCallback(() => {
    if (!("geolocation" in navigator)) return;
    setLocating(true);
    setSearchError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const lat = Number(pos.coords.latitude.toFixed(7));
        const lng = Number(pos.coords.longitude.toFixed(7));
        onChange?.(lat, lng);
      },
      () => {
        setLocating(false);
        setSearchError("Could not retrieve current location.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, [onChange]);

  const leafletHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .pulse-pin-wrap {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: grab;
    }
    .pulse-dot {
      width: 16px;
      height: 16px;
      background: #e85d26;
      border: 3px solid #ffffff;
      border-radius: 50%;
      box-shadow: 0 3px 8px rgba(0,0,0,0.35);
      position: relative;
      z-index: 2;
    }
    .pulse-ring {
      position: absolute;
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background: rgba(60, 110, 230, 0.3);
      animation: pulsate 2s infinite ease-out;
      z-index: 1;
    }
    @keyframes pulsate {
      0% { transform: scale(0.5); opacity: 1; }
      100% { transform: scale(1.6); opacity: 0; }
    }
    .leaflet-control-attribution {
      font-size: 9px !important;
      background: rgba(255, 255, 255, 0.7) !important;
      padding: 0 4px !important;
    }
    .geofence-popup {
      font-size: 12px;
      font-weight: 600;
      color: #1e293b;
      padding: 2px 4px;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    var map = L.map('map', {
      zoomControl: true,
      attributionControl: true
    }).setView([${centerLat}, ${centerLng}], ${zoom});

    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=cb1_4wc4_1_2a10eb15615bb9a9534da9f9', {
      subdomains: 'abcd',
      maxZoom: 20,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> © <a href="https://carto.com/attributions" target="_blank">CARTO</a>'
    }).addTo(map);

    var marker = null;
    var circle = null;
    var isReadOnly = ${readOnly};

    var pinIcon = L.divIcon({
      className: 'pulse-pin-wrap',
      html: '<div class="pulse-ring"></div><div class="pulse-dot"></div>',
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });

    function setLocation(lat, lng, radius, pan) {
      if (!marker) {
        marker = L.marker([lat, lng], {
          icon: pinIcon,
          draggable: !isReadOnly
        }).addTo(map);

        marker.on('dragend', function(e) {
          var pos = e.target.getLatLng();
          if (circle) circle.setLatLng(pos);
          window.parent.postMessage({ type: 'leaflet_coords_changed', lat: pos.lat, lng: pos.lng }, '*');
        });
      } else {
        marker.setLatLng([lat, lng]);
        marker.dragging[isReadOnly ? 'disable' : 'enable']();
      }

      if (!circle) {
        circle = L.circle([lat, lng], {
          radius: radius,
          color: '#e85d26',
          fillColor: '#e85d26',
          fillOpacity: 0.18,
          weight: 2
        }).addTo(map);
      } else {
        circle.setLatLng([lat, lng]);
        circle.setRadius(radius);
      }

      if (pan) {
        map.setView([lat, lng], Math.max(map.getZoom(), 15));
      }
    }

    ${hasCoords ? `setLocation(${numLat}, ${numLng}, ${numRadius}, false);` : ""}

    if (!isReadOnly) {
      map.on('click', function(e) {
        setLocation(e.latlng.lat, e.latlng.lng, ${numRadius}, false);
        window.parent.postMessage({ type: 'leaflet_coords_changed', lat: e.latlng.lat, lng: e.latlng.lng }, '*');
      });
    }

    window.addEventListener('message', function(event) {
      var d = event.data;
      if (!d || d.type !== 'update_map') return;
      isReadOnly = !!d.readOnly;
      if (d.hasCoords) {
        setLocation(d.lat, d.lng, d.radius, true);
      } else if (marker) {
        map.removeLayer(marker);
        marker = null;
        if (circle) {
          map.removeLayer(circle);
          circle = null;
        }
        map.setView([d.lat, d.lng], d.zoom);
      }
    });
  </script>
</body>
</html>`;

  return (
    <div className={`space-y-2 w-full ${className}`}>
      {/* Interactive Controls Bar when not readOnly */}
      {!readOnly && (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <form onSubmit={handleSearch} className="flex-1 flex items-center gap-1.5">
            <div className="relative flex-1">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full text-sm min-h-11 px-5 rounded-full border-2 border-loop-cream-dim bg-white font-semibold text-loop-navy placeholder-loop-ink-soft/60 focus:outline-none focus:ring-4 focus:ring-loop-orange/20 focus:border-loop-orange"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-loop-ink-soft/70 hover:text-loop-ink-soft text-xs"
                >
                  ✕
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              className="admin-focus min-h-11 px-5 text-sm font-extrabold rounded-full bg-loop-navy text-loop-cream hover:bg-loop-orange hover:text-loop-navy transition disabled:opacity-50 cursor-pointer shrink-0 flex items-center gap-1.5"
            >
              {searching ? (
                <span className="animate-spin text-sm">⟳</span>
              ) : (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
                </svg>
              )}
              <span>Search</span>
            </button>
          </form>

          <button
            type="button"
            onClick={handleLocateMe}
            disabled={locating}
            className="admin-focus min-h-11 px-5 text-sm font-extrabold rounded-full bg-loop-cream-dim hover:bg-loop-sky text-loop-navy transition shrink-0 flex items-center justify-center gap-1.5 cursor-pointer"
            title="Use current GPS position"
          >
            <svg className="w-3.5 h-3.5 text-loop-orange-deep" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 21s-7-5.444-7-11a7 7 0 1114 0c0 5.556-7 11-7 11zm0-8.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
            </svg>
            <span>{locating ? "Locating…" : "Current GPS"}</span>
          </button>
        </div>
      )}

      {searchError && (
        <p className="rounded-2xl bg-loop-coral/10 px-4 py-2.5 text-sm font-bold text-loop-coral">{searchError}</p>
      )}

      {/* Map Card */}
      <div
        className="relative w-full rounded-[28px] overflow-hidden ring-1 ring-loop-cream-dim bg-loop-cream-dim/40"
        style={{ height }}
      >
        <iframe
          ref={iframeRef}
          srcDoc={leafletHtml}
          title="Leaflet Project Location Map"
          className="w-full h-full border-0 block"
          sandbox="allow-scripts allow-same-origin"
        />

        {/* Floating coordinates badge */}
        {hasCoords ? (
          <div className="absolute bottom-3 left-3 pointer-events-none z-10 bg-loop-navy/90 backdrop-blur px-3.5 py-2 rounded-full shadow flex items-center gap-3 text-[11px] font-mono font-bold text-loop-cream">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-loop-navy" />
              {numLat!.toFixed(6)}, {numLng!.toFixed(6)}
            </span>
            <span className="text-loop-ink-soft/70">|</span>
            <span className="font-sans font-medium text-loop-ink-soft">
              Radius: {numRadius}m
            </span>
          </div>
        ) : !readOnly ? (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none z-10 bg-loop-navy/90 text-loop-cream text-xs font-bold px-4 py-2 rounded-full shadow backdrop-blur">
            📍 Click map or search address to place pin
          </div>
        ) : null}
      </div>
    </div>
  );
}
