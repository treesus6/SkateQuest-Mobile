import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import CallOutsScreenVerified from '../../screens/CallOutsScreenVerified';

const mockRpc = jest.fn();
const mockPickVideo = jest.fn();
const mockUploadVideo = jest.fn();
const mockSaveMediaToDatabase = jest.fn();

const calloutRow = {
  id: 'callout-1',
  challenger_id: 'challenger-1',
  challenged_id: 'user-1',
  trick_name: 'Kickflip',
  park_id: null,
  message: null,
  status: 'accepted',
  challenged_video_url: null,
  xp_stake: 100,
  created_at: '2026-12-30T00:00:00.000Z',
  expires_at: '2027-01-06T00:00:00.000Z',
  challenger: { id: 'challenger-1', username: 'challenger', display_name: 'Challenger' },
  challenged: { id: 'user-1', username: 'me', display_name: 'Me' },
  spot: null,
};

const mockAuthState = { user: { id: 'user-1' } };
jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: () => mockAuthState,
}));
jest.mock('../../lib/useNavigation', () => ({
  useRoute: () => ({ params: {} }),
}));
jest.mock('../../lib/currentLocation', () => ({
  getCurrentLocation: jest.fn(),
}));
jest.mock('../../lib/mediaUpload', () => ({
  pickVideo: (...args: unknown[]) => mockPickVideo(...args),
  uploadVideo: (...args: unknown[]) => mockUploadVideo(...args),
  saveMediaToDatabase: (...args: unknown[]) => mockSaveMediaToDatabase(...args),
}));
jest.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => Promise.resolve({ data: [calloutRow], error: null }),
        }),
      }),
    }),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockPickVideo.mockResolvedValue({ uri: 'file:///proof.mp4', duration: 4200 });
  mockUploadVideo.mockResolvedValue({
    url: 'https://example.test/skatetv-clips/callout-callout-1/user-1/proof.mp4',
    type: 'video',
    fileSize: 1234,
    duration: 4200,
  });
  mockSaveMediaToDatabase.mockResolvedValue({ id: 'media-1' });
  mockRpc.mockResolvedValue({ data: null, error: null });
});

it('saves uploaded proof to media and submits p_media_id to submit_callout_proof', async () => {
  const view = await render(<CallOutsScreenVerified />);

  await waitFor(() => expect(view.getByText('UPLOAD LANDING')).toBeTruthy());
  await fireEvent.press(view.getByText('UPLOAD LANDING'));

  await waitFor(() =>
    expect(mockRpc).toHaveBeenCalledWith('submit_callout_proof', {
      p_callout_id: 'callout-1',
      p_media_id: 'media-1',
    })
  );
  expect(mockSaveMediaToDatabase).toHaveBeenCalledWith(
    'user-1',
    expect.objectContaining({ type: 'video' }),
    { trickName: 'Kickflip' }
  );
  expect(mockRpc).not.toHaveBeenCalledWith(
    'submit_callout_proof',
    expect.objectContaining({ p_video_url: expect.anything() })
  );
});
