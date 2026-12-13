import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { socketService } from './SocketService';
import { DeviceEventEmitter } from 'react-native';
import type { GeoPoint } from '@runwars/shared';

export const BACKGROUND_LOCATION_TASK = 'BACKGROUND_LOCATION_TASK';
const BG_POINTS_STORAGE_KEY = '@strideclash:bgPoints:v1';

// Local temporary array to hold points collected during background session
let backgroundPoints: GeoPoint[] = [];

export function getBackgroundPoints(): GeoPoint[] {
  return backgroundPoints;
}

export async function loadPersistedBackgroundPoints(): Promise<GeoPoint[]> {
  try {
    const raw = await AsyncStorage.getItem(BG_POINTS_STORAGE_KEY);
    if (!raw) return backgroundPoints;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const merged = [...parsed, ...backgroundPoints];
      const byTs = new Map<number, GeoPoint>();
      for (const p of merged) {
        if (p && typeof p.latitude === 'number' && typeof p.longitude === 'number' && typeof p.timestamp === 'number') {
          byTs.set(p.timestamp, p);
        }
      }
      return Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
    }
  } catch {}
  return backgroundPoints;
}

export function clearBackgroundPoints() {
  backgroundPoints = [];
  AsyncStorage.removeItem(BG_POINTS_STORAGE_KEY).catch(() => {});
}

TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error('[BackgroundLocation] Task error:', error.message);
    return;
  }
  if (data) {
    const { locations } = data as { locations: any[] };
    // Filter out low-accuracy background fixes (> 50 m)
    const accurateLocations = locations.filter(
      (loc: any) => loc.coords.accuracy === null || loc.coords.accuracy <= 50
    );
    if (accurateLocations.length === 0) return;

    const newPoints: GeoPoint[] = accurateLocations.map((loc: any) => ({
      latitude: loc.coords.latitude,
      longitude: loc.coords.longitude,
      timestamp: loc.timestamp || Date.now(),
    }));

    const speedKmh = accurateLocations[0]?.coords?.speed && accurateLocations[0].coords.speed > 0
      ? accurateLocations[0].coords.speed * 3.6
      : 0;

    backgroundPoints.push(...newPoints);
    if (backgroundPoints.length > 5000) {
      backgroundPoints = backgroundPoints.slice(-5000);
    }
    AsyncStorage.setItem(BG_POINTS_STORAGE_KEY, JSON.stringify(backgroundPoints)).catch(() => {});

    // Broadcast to active screen listeners
    DeviceEventEmitter.emit('backgroundLocationUpdate', {
      points: newPoints,
      speedKmh,
    });

    // Emit live to socket if connected
    const currentUserId = socketService.userId;
    if (currentUserId && socketService.socket?.connected && newPoints.length > 0) {
      const lastPt = newPoints[newPoints.length - 1];
      if (lastPt) {
        socketService.emitLocationUpdate({
          userId: currentUserId,
          point: lastPt,
          speedKmh,
        });
      }
    }
  }
});
