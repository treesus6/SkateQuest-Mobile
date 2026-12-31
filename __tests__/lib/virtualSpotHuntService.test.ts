/// <reference path="../../types/testEnvShims.d.ts" />
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { virtualSpotHuntService, parseVirtualHuntMarker } from '../../lib/virtualSpotHuntService';
import { supabase } from '../../lib/supabase';
const mockRpc = supabase.rpc as unknown as { mockResolvedValue: (v: any) => void };
const token = '12345678-1234-1234-1234-123456789abc';
const location = { latitude: 45.6, longitude: -122.7, accuracy: 20 };
describe('virtual spot hunt service', () => {
  beforeEach(() => jest.clearAllMocks());
  it('recognizes only our virtual marker payload', () => {
    expect(parseVirtualHuntMarker('SKATEQUEST-HUNT:' + token)).toBe(token);
    expect(parseVirtualHuntMarker('https://unrelated.invalid')).toBeNull();
  });
  it('requires fresh accurate coordinates for a marker', async () => {
    await expect(
      virtualSpotHuntService.requestMarker('h1', { ...location, accuracy: null })
    ).rejects.toThrow('accurate');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
  it('issues the virtual marker through the server', async () => {
    mockRpc.mockResolvedValue({
      data: { token, expires_at: '2026-12-31T10:00:00Z', already_discovered: false },
      error: null,
    });
    await expect(virtualSpotHuntService.requestMarker('h1', location)).resolves.toMatchObject({
      token,
    });
    expect(supabase.rpc).toHaveBeenCalledWith('request_virtual_hunt_marker', {
      p_hunt_id: 'h1',
      p_latitude: 45.6,
      p_longitude: -122.7,
      p_accuracy: 20,
    });
  });
  it('uses the same owner-bound token, location and difficulty for redeem', async () => {
    mockRpc.mockResolvedValue({
      data: { challenge_id: 'challenge-1', already_discovered: false },
      error: null,
    });
    await expect(virtualSpotHuntService.redeem(token, location, 'advanced')).resolves.toMatchObject(
      { challenge_id: 'challenge-1' }
    );
    expect(supabase.rpc).toHaveBeenCalledWith('redeem_virtual_hunt_marker', {
      p_token: token,
      p_latitude: 45.6,
      p_longitude: -122.7,
      p_accuracy: 20,
      p_difficulty: 'advanced',
    });
  });
  it('does not invent a hunt when the server rejects proximity', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'Move closer to the public skatepark marker' },
    });
    await expect(virtualSpotHuntService.requestMarker('h1', location)).rejects.toThrow(
      'Move closer'
    );
  });
});
