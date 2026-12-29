import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Platform,
  TouchableOpacity,
  Image,
  Linking,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { CARTO_API_KEY } from '../lib/config';

export interface LocationMapProps {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  height?: number;
  label?: string;
}

export function LocationMap({
  latitude,
  longitude,
  accuracy,
  height = 200,
  label,
}: LocationMapProps) {
  const handleOpenInteractiveMap = async () => {
    const geoUrl = Platform.select({
      ios: `maps:0,0?q=${latitude},${longitude}`,
      android: `geo:0,0?q=${latitude},${longitude}(${encodeURIComponent(label || 'Work Location')})`,
      default: `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`,
    });
    try {
      const canOpen = await Linking.canOpenURL(geoUrl);
      if (canOpen) {
        await Linking.openURL(geoUrl);
        return;
      }
    } catch {
      // Fallback
    }
    try {
      await WebBrowser.openBrowserAsync(`https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`);
    } catch {
      // Fallback
    }
  };

  // Convert lat/long to CartoDB Voyager tile at zoom 16 for native preview (high-DPI @2x, free from OSM blocking)
  const zoom = 16;
  const latRad = (latitude * Math.PI) / 180;
  const n = Math.pow(2, zoom);
  const xTile = Math.floor(((longitude + 180) / 360) * n);
  const yTile = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  const tileUrl = `https://a.basemaps.cartocdn.com/rastertiles/voyager/${zoom}/${xTile}/${yTile}@2x.png?key=${CARTO_API_KEY}`;

  if (Platform.OS === 'web') {
    const leafletHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #F3E8D5; }
    .pulse-wrapper {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .pulse-dot {
      width: 14px;
      height: 14px;
      background: #E85D26;
      border: 2.5px solid #FFFFFF;
      border-radius: 50%;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
      position: relative;
      z-index: 2;
    }
    .pulse-ring {
      position: absolute;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: rgba(232, 93, 38, 0.35);
      animation: pulsate 2s infinite ease-out;
      z-index: 1;
    }
    @keyframes pulsate {
      0% { transform: scale(0.6); opacity: 1; }
      100% { transform: scale(1.6); opacity: 0; }
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    var map = L.map('map', {
      zoomControl: true,
      attributionControl: false
    }).setView([${latitude}, ${longitude}], 16);

    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${CARTO_API_KEY}', {
      subdomains: 'abcd',
      maxZoom: 20
    }).addTo(map);

    var customIcon = L.divIcon({
      className: 'pulse-wrapper',
      html: '<div class="pulse-ring"></div><div class="pulse-dot"></div>',
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });

    L.marker([${latitude}, ${longitude}], { icon: customIcon }).addTo(map);

    ${
      accuracy
        ? `L.circle([${latitude}, ${longitude}], {
            radius: ${accuracy},
            color: '#E85D26',
            fillColor: '#E85D26',
            fillOpacity: 0.15,
            weight: 1.5
          }).addTo(map);`
        : ''
    }
  </script>
</body>
</html>`;

    return (
      <View style={[styles.container, { height }]}>
        {React.createElement('iframe', {
          srcDoc: leafletHtml,
          style: {
            width: '100%',
            height: '100%',
            border: 'none',
            borderRadius: 18,
          },
          title: 'Location Map',
        })}
      </View>
    );
  }

  return (
    <View style={[styles.container, { height }]}>
      <Image
        source={{ uri: tileUrl }}
        style={styles.nativeMapTile}
        resizeMode="cover"
      />
      {/* Visual pulse pin */}
      <View style={styles.pinWrapper} pointerEvents="none">
        <View style={styles.nativePulseRing} />
        <View style={styles.nativePinDot} />
      </View>

      {/* Interactive Overlay Button */}
      <TouchableOpacity
        style={styles.openMapBtn}
        onPress={handleOpenInteractiveMap}
        activeOpacity={0.85}
      >
        <Text style={styles.openMapBtnText}>📍 Open Interactive Map</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#F3E8D5',
    borderWidth: 1,
    borderColor: '#EAD9C2',
    position: 'relative',
  },
  nativeMapTile: {
    width: '100%',
    height: '100%',
  },
  pinWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nativePulseRing: {
    position: 'absolute',
    width: 36,
    height: 36,
    borderRadius: 22,
    backgroundColor: 'rgba(232, 93, 38, 0.25)',
  },
  nativePinDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#E85D26',
    borderWidth: 3,
    borderColor: '#FFF6E9',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 3,
    elevation: 4,
  },
  openMapBtn: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#D9C9AE',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 2,
    elevation: 2,
  },
  openMapBtnText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 11,
    color: '#081A2A',
  },
});
