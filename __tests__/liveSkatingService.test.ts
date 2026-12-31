jest.mock('../lib/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));

import { supabase } from '../lib/supabase';
import { liveSkatingService, mergeLiveSkaters, SpotPresence, CruisingPresence } from '../lib/liveSkatingService';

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

describe('location-free status service', () => {
  const from = supabase.from as jest.Mock;
  const rpc = supabase.rpc as jest.Mock;
  // Use separate builders so tests cannot accidentally satisfy both requests
  // with the same row shape. No hosted connection is involved.
  const feedBuilder = (data: unknown, error: unknown = null) => ({
    select: jest.fn().mockReturnThis(), gt: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(), limit: jest.fn().mockResolvedValue({ data, error }),
  });
  const ownBuilder = (data: unknown, error: unknown = null) => ({
    select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error }),
  });
  const activeOwn = { ...cruising, expires_at: '2030-01-01T00:00:00Z' };
  beforeEach(() => { jest.clearAllMocks(); });

  it('reads the two feeds with explicit safe fields, expiry, ordering and limit', async () => {
    const spots = feedBuilder([{ ...spot, expires_at: '2030-01-01T00:00:00Z' }]);
    const cruises = feedBuilder([activeOwn]);
    from.mockImplementation((table: string) => (table === 'live_checkins' ? spots : cruises) as never);
    const result = await liveSkatingService.getActive(2);
    expect(from.mock.calls.map(([table]) => table)).toEqual(['live_checkins', 'skating_now']);
    expect(spots.select).toHaveBeenCalledWith('id,user_id,park_name,message,created_at,expires_at,profiles(username,avatar_url)');
    expect(cruises.select).toHaveBeenCalledWith('user_id,started_at,expires_at,profiles(username,avatar_url)');
    expect(spots.gt).toHaveBeenCalledWith('expires_at', expect.any(String));
    expect(cruises.gt).toHaveBeenCalledWith('expires_at', expect.any(String));
    expect(spots.order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(cruises.order).toHaveBeenCalledWith('started_at', { ascending: false });
    expect(spots.limit).toHaveBeenCalledWith(2);
    expect(cruises.limit).toHaveBeenCalledWith(2);
    expect(result.map(row => row.mode)).toEqual(['cruising', 'spot']);
  });

  it.each(['live_checkins', 'skating_now'])('propagates %s read failure rather than returning partial or empty peer data', async table => {
    const denied = { code: '42501', message: 'denied' };
    from.mockImplementation((name: string) => feedBuilder([], name === table ? denied : null) as never);
    await expect(liveSkatingService.getActive()).rejects.toEqual(denied);
  });

  it('filters an expired own row and throws a failed own read', async () => {
    const expired = ownBuilder({ ...activeOwn, expires_at: '2000-01-01T00:00:00Z' });
    from.mockReturnValueOnce(expired as never);
    await expect(liveSkatingService.getOwn('skater-2')).resolves.toBeNull();
    expect(expired.eq).toHaveBeenCalledWith('user_id', 'skater-2');
    from.mockReturnValueOnce(ownBuilder(null, { code: '42501' }) as never);
    await expect(liveSkatingService.getOwn('skater-2')).rejects.toEqual({ code: '42501' });
  });

  it('starts using the auth-bound RPC without sending coordinates, and confirms the exact expiry', async () => {
    rpc.mockResolvedValueOnce({ data: activeOwn.expires_at, error: null } as never);
    from.mockReturnValueOnce(ownBuilder(activeOwn) as never);
    await expect(liveSkatingService.start('skater-2')).resolves.toEqual(activeOwn);
    expect(rpc).toHaveBeenCalledWith('start_skating_now');
    rpc.mockResolvedValueOnce({ data: '2031-01-01T00:00:00Z', error: null } as never);
    from.mockReturnValueOnce(ownBuilder(activeOwn) as never);
    await expect(liveSkatingService.start('skater-2')).rejects.toThrow('could not be confirmed');
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } } as never);
    await expect(liveSkatingService.start('skater-2')).rejects.toEqual({ code: '42501' });
  });

  it('stops only by owner filter and fails if the persisted row is still present', async () => {
    const deletion = { delete: jest.fn().mockReturnThis(), eq: jest.fn().mockResolvedValue({ error: null }) };
    from.mockReturnValueOnce(deletion as never).mockReturnValueOnce(ownBuilder(null) as never);
    await expect(liveSkatingService.stop('skater-2')).resolves.toBeUndefined();
    expect(deletion.eq).toHaveBeenCalledWith('user_id', 'skater-2');
    from.mockReturnValueOnce(deletion as never).mockReturnValueOnce(ownBuilder(activeOwn) as never);
    await expect(liveSkatingService.stop('skater-2')).rejects.toThrow('could not be cleared');
    deletion.eq.mockResolvedValueOnce({ error: { code: '42501' } });
    from.mockReturnValueOnce(deletion as never);
    await expect(liveSkatingService.stop('skater-2')).rejects.toEqual({ code: '42501' });
  });
});
