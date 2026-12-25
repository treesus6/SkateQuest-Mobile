jest.mock('../lib/supabase', () => ({ supabase: {} }));

import { mergeLiveSkaters, SpotPresence, CruisingPresence } from '../lib/liveSkatingService';

const now = Date.parse('2026-12-25T18:00:00Z');
const spot: SpotPresence = {
  id: 'spot-checkin', user_id: 'skater-1', park_name: 'Real spot', message: 'Session',
  created_at: '2026-12-25T17:30:00Z', expires_at: '2026-12-25T20:00:00Z',
  profiles: { username: 'skater', avatar_url: null },
};
const cruising: CruisingPresence = {
  user_id: 'skater-2', started_at: '2026-12-25T17:50:00Z', expires_at: '2026-12-25T18:50:00Z',
  profiles: { username: 'cruiser', avatar_url: null },
};

describe('location-free live skating feed', () => {
  it('shows a skater without a mapped spot, coordinates, or fabricated check-in', () => {
    const result = mergeLiveSkaters([spot], [cruising], 50, now);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ mode: 'cruising', user_id: 'skater-2', park_name: null, message: null });
    expect(result[1]).toMatchObject({ mode: 'spot', park_name: 'Real spot' });
  });
  it('keeps only the latest status for each user', () => {
    expect(mergeLiveSkaters([spot], [{ ...cruising, user_id: spot.user_id }], 50, now)).toEqual([
      expect.objectContaining({ mode: 'cruising', user_id: spot.user_id }),
    ]);
    expect(mergeLiveSkaters([{ ...spot, created_at: '2026-12-25T17:55:00Z' }], [{ ...cruising, user_id: spot.user_id }], 50, now))
      .toEqual([expect.objectContaining({ mode: 'spot' })]);
  });
  it('excludes expired or invalid statuses and applies the feed limit', () => {
    expect(mergeLiveSkaters([spot], [{ ...cruising, expires_at: '2026-12-25T18:00:00Z' }], 50, now))
      .toEqual([expect.objectContaining({ mode: 'spot' })]);
    expect(mergeLiveSkaters([], [{ ...cruising, expires_at: 'invalid' }], 50, now)).toEqual([]);
    expect(mergeLiveSkaters([spot], [cruising], 1, now)).toHaveLength(1);
  });
});
