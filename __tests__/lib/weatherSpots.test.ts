import { describe, expect, it, jest } from '@jest/globals';
import { loadNearbyWeatherSpots, withWeatherDeadline, WEATHER_SPOT_RADIUS_METERS } from '../../lib/weatherSpots';

const row = (id: string, meters: number) => ({
  id, name: id, latitude: 45.6, longitude: -122.6,
  rating: 4.5, distance_meters: meters, spot_type: 'PARK',
});

describe('Weather spots nearby contract', () => {
  it('requests one bounded location query and selects nearest valid spots before the display cap', async () => {
    const data = Array.from({ length: 60 }, (_, i) => row('spot-' + i, 6000 - i * 100));
    data.unshift(row('outside', WEATHER_SPOT_RADIUS_METERS + 1));
    const nearby = jest.fn(async (_lat: number, _lon: number, _radius: number) => ({ data, error: null }));
    const spots = await loadNearbyWeatherSpots(45.6, -122.6, nearby);
    expect(nearby).toHaveBeenCalledWith(45.6, -122.6, 50000);
    expect(spots).toHaveLength(20);
    expect(spots[0]).toMatchObject({ id: 'spot-59', rating: 4.5, distanceMiles: 100 / 1609.344, shelter: 'unknown' });
    expect(spots.some(spot => spot.id === 'outside')).toBe(false);
  });

  it('does not infer covered skating from an unverified park or picnic shelter field', async () => {
    const nearby = async () => ({ data: [{ ...row('park', 200), obstacles: ['picnic shelter'], has_covered_area: true }], error: null });
    expect((await loadNearbyWeatherSpots(45.6, -122.6, nearby))[0].shelter).toBe('unknown');
  });

  it('returns empty results and rejects backend errors instead of inventing results', async () => {
    await expect(loadNearbyWeatherSpots(45.6, -122.6, async () => ({ data: [], error: null }))).resolves.toEqual([]);
    await expect(loadNearbyWeatherSpots(45.6, -122.6, async () => ({ data: null, error: { code: '42P01' } }))).rejects.toThrow('Nearby spots could not be loaded.');
  });
});


describe('Weather request deadlines', () => {
  it('propagates an actual result or rejection before the deadline', async () => {
    await expect(withWeatherDeadline(Promise.resolve('actual'), 1000, 'timed out')).resolves.toBe('actual');
    await expect(withWeatherDeadline(Promise.reject(new Error('provider failed')), 1000, 'timed out')).rejects.toThrow('provider failed');
  });

  it('rejects a stalled request and ignores a late result', async () => {
    jest.useFakeTimers();
    try {
      let finish!: (value: string) => void;
      const request = new Promise<string>(resolve => { finish = resolve; });
      const result = withWeatherDeadline(request, 100, 'timed out');
      const assertion = expect(result).rejects.toThrow('timed out');
      await jest.advanceTimersByTimeAsync(100);
      await assertion;
      finish('late');
      await expect(result).rejects.toThrow('timed out');
    } finally {
      jest.useRealTimers();
    }
  });
});
