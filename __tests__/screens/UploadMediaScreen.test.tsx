/// <reference path="../../types/testEnvShims.d.ts" />
import React from 'react';
import { Alert, Platform } from 'react-native';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import UploadMediaScreen from '../../screens/UploadMediaScreen';
import { uploadQuestProof } from '../../lib/uploadMedia';

const mockUpload = jest.fn();
const mockGetPublicUrl = jest.fn();
const mockInsert = jest.fn();
const mockRpc = jest.fn();
const mockBytes = jest.fn();
const mockFeed = jest.fn();
let mockRoute: Record<string, string>;

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  MediaTypeOptions: { Videos: 'Videos' },
  UIImagePickerControllerQualityType: { Medium: 1 },
}));
// SDK 57: legacy readAsStringAsync/getInfoAsync throw at runtime (Tree hit
// "Photo not saved" on device). Uploads must use the new File API; the legacy
// entry point is mocked to throw so any regression fails here first.
jest.mock('expo-file-system', () => ({
  File: class MockFile {
    uri: string;
    size = 3;
    constructor(uri: string) {
      this.uri = uri;
    }
    bytes = (...args: unknown[]) => mockBytes(...args);
  },
  readAsStringAsync: jest.fn(async () => {
    throw new Error('Method readAsStringAsync imported from "expo-file-system" is deprecated.');
  }),
  getInfoAsync: jest.fn(async () => {
    throw new Error('Method getInfoAsync imported from "expo-file-system" is deprecated.');
  }),
}));
jest.mock('expo-file-system/legacy', () => ({
  readAsStringAsync: jest.fn(async () => {
    throw new Error('expo-file-system/legacy must not be used; migrate to the File API.');
  }),
  getInfoAsync: jest.fn(async () => {
    throw new Error('expo-file-system/legacy must not be used; migrate to the File API.');
  }),
}));
jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: () => ({ user: { id: 'skater-a' } }),
}));
jest.mock('../../lib/useNavigation', () => ({
  useNavigation: () => ({ goBack: jest.fn() }),
  useRoute: () => ({ params: mockRoute }),
}));
jest.mock('../../lib/feedService', () => ({
  feedService: { create: (...args: unknown[]) => mockFeed(...args) },
}));
jest.mock('../../lib/trickAnalyzer', () => ({
  analyzeTrickVideo: jest.fn(),
  saveAnalysisResult: jest.fn(),
}));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('../../lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: (...args: unknown[]) => mockUpload(...args),
        getPublicUrl: (...args: unknown[]) => mockGetPublicUrl(...args),
      }),
    },
    from: () => ({
      insert: (...args: unknown[]) => {
        mockInsert(...args);
        return {
          select: () => ({
            single: async () => ({
              data: { id: 'media-a', url: 'https://example.test/proof.mp4' },
              error: null,
            }),
          }),
        };
      },
    }),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

const mockAlert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
const nativeUri = 'file:///cache/ollie.mp4';

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  mockRoute = { initialTrickName: 'Ollie', bountyId: 'bounty-a' };
  (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue({
    canceled: false,
    assets: [{ uri: nativeUri }],
  });
  mockBytes.mockResolvedValue(new Uint8Array([0, 1, 2]));
  mockUpload.mockResolvedValue({ error: null });
  mockGetPublicUrl.mockReturnValue({ data: { publicUrl: 'https://example.test/proof.mp4' } });
  mockRpc.mockResolvedValue({ data: null, error: null });
  mockFeed.mockResolvedValue({ error: null });
});
afterEach(cleanup);
jest.setTimeout(30000);

async function chooseAndSubmit(button: string) {
  const view = await render(<UploadMediaScreen />);
  await fireEvent.press(view.getByText('Video from Gallery'));
  await waitFor(() => expect(view.getByText('Preview')).toBeTruthy());
  await fireEvent.press(view.getByText(button));
  return view;
}

it('submits actual local video bytes and metadata before the bounty proof RPC', async () => {
  await chooseAndSubmit('Submit Bounty Proof');
  await waitFor(() =>
    expect(mockAlert).toHaveBeenCalledWith('Success', expect.stringContaining('Bounty proof uploaded'), expect.any(Array))
  );
  const [path, body, options] = mockUpload.mock.calls[0];
  expect(path).toMatch(/^user_videos\/skater-a\/\d+\.mp4$/);
  expect(Array.from(new Uint8Array(body))).toEqual([0, 1, 2]);
  expect(options).toEqual({ contentType: 'video/mp4', upsert: false });
  expect(mockInsert).toHaveBeenCalledWith([
    expect.objectContaining({ user_id: 'skater-a', type: 'video', file_size: 3, trick_name: 'Ollie' }),
  ]);
  expect(mockRpc).toHaveBeenCalledWith('submit_bounty_claim', { p_bounty_id: 'bounty-a', p_media_id: 'media-a' });
});

it('uses the same readable local media bytes for challenge proof', async () => {
  mockRoute = { initialTrickName: 'Ollie', challengeId: 'challenge-a' };
  await chooseAndSubmit('Submit Challenge Proof');
  await waitFor(() =>
    expect(mockAlert).toHaveBeenCalledWith('Success', expect.stringContaining('Challenge proof uploaded'), expect.any(Array))
  );
  expect(mockRpc).toHaveBeenCalledWith('submit_challenge_proof', { p_challenge_id: 'challenge-a', p_media_id: 'media-a' });
});

it('does not insert or claim proof when media storage rejects upload', async () => {
  mockUpload.mockResolvedValueOnce({ error: new Error('Storage rejected video') });
  await chooseAndSubmit('Submit Bounty Proof');
  await waitFor(() => expect(mockAlert).toHaveBeenCalledWith('Error', 'Storage rejected video'));
  expect(mockInsert).not.toHaveBeenCalled();
  expect(mockRpc).not.toHaveBeenCalled();
});

it('reads native video for the alternate quest proof uploader as well', async () => {
  expect(await uploadQuestProof(nativeUri, 'quest-a', 'skater-a')).toEqual({
    url: 'https://example.test/proof.mp4', error: null,
  });
  expect(mockUpload).toHaveBeenCalledWith(
    expect.stringMatching(/^quest-quest-a\/skater-a\/\d+\.mp4$/),
    new Uint8Array([0, 1, 2]),
    { contentType: 'video/mp4', upsert: false },
  );
});
