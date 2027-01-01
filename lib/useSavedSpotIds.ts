import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { savedSpotsService } from './savedSpotsService';
import { Logger } from './logger';

type Cache = { ids: string[]; adds: string[]; removes: string[] };

// Serialize reads and writes even across map remounts.
let queue = Promise.resolve();

export function useSavedSpotIds(userId: string | undefined, online: boolean) {
  // The legacy shared key has no reliable owner. Never upload it to a new account.
  const key = userId ? 'saved_spot_ids:user:' + userId : 'saved_spot_ids:guest';
  const [state, setState] = useState<{ key: string; ids: Set<string> }>();
  const current = useRef<string | null>(key);

  useEffect(() => {
    current.current = key;
    let active = true;
    queue = queue
      .then(async () => {
        if (!active) return;
        const raw = await AsyncStorage.getItem(key);
        const cache: Cache = raw ? JSON.parse(raw) : { ids: [], adds: [], removes: [] };
        if (active) setState({ key, ids: new Set(cache.ids) });
        if (!active || !userId || !online) return;
        const remaining: string[] = [];
        for (const id of cache.removes) {
          if (!active) return;
          try {
            await savedSpotsService.unsaveSpot(userId, id);
          } catch {
            remaining.push(id);
          }
        }
        if (!active) return;
        const result = await savedSpotsService.reconcileSavedSpots(userId, cache.adds);
        if (result.error) throw result.error;
        const ids = result.data.filter(id => !remaining.includes(id));
        await AsyncStorage.setItem(
          key,
          JSON.stringify({ ids, adds: result.pendingLocalIds, removes: remaining })
        );
        if (active) {
          setState({ key, ids: new Set(ids) });
          if (remaining.length || result.pendingLocalIds.length) {
            Alert.alert('Bookmarks pending', 'Some changes will retry when you reconnect.');
          }
        }
      })
      .catch(error => {
        Logger.error('Saved spots reconcile failed', error);
        if (active)
          Alert.alert(
            'Bookmarks unavailable',
            'Could not refresh bookmarks. Check your connection and retry.'
          );
      });
    return () => {
      active = false;
      current.current = null;
    };
  }, [key, online, userId]);

  function toggleSave(spot: { id: string }) {
    queue = queue
      .then(async () => {
        const raw = await AsyncStorage.getItem(key);
        const cache: Cache = raw ? JSON.parse(raw) : { ids: [], adds: [], removes: [] };
        const ids = new Set(cache.ids);
        const saving = !ids.has(spot.id);
        if (saving) ids.add(spot.id);
        else ids.delete(spot.id);
        cache.adds = cache.adds.filter(id => id !== spot.id);
        cache.removes = cache.removes.filter(id => id !== spot.id);
        if (userId && online) {
          if (saving) await savedSpotsService.saveSpot(userId, spot.id);
          else await savedSpotsService.unsaveSpot(userId, spot.id);
        } else if (userId) {
          (saving ? cache.adds : cache.removes).push(spot.id);
        }
        await AsyncStorage.setItem(key, JSON.stringify({ ...cache, ids: [...ids] }));
        if (current.current === key) setState({ key, ids });
      })
      .catch(error => {
        Logger.error('Bookmark sync failed', error, { spot_id: spot.id });
        if (current.current === key)
          Alert.alert(
            'Bookmark not saved',
            'Could not confirm your bookmark change. Refresh and try again.'
          );
      });
    return queue;
  }

  return { savedSpotIds: state?.key === key ? state.ids : new Set<string>(), toggleSave };
}
