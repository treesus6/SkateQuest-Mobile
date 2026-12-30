/// <reference path="../../types/testEnvShims.d.ts" />
import { downloadGoProClip, type GoProMediaItem } from '../../lib/goProService';

const mockDownloadAsync = jest.fn();
const mockCreateDownloadTask = jest.fn();

jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: class MockFile {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = 'file:///cache/' + String(parts[parts.length - 1]);
    }
    static createDownloadTask = (...args: unknown[]) => mockCreateDownloadTask(...args);
  },
  // SDK 57 main-entry legacy methods throw at runtime; GoPro download must not use them.
  createDownloadResumable: jest.fn(() => {
    throw new Error(
      'Method createDownloadResumable imported from "expo-file-system" is deprecated.'
    );
  }),
}));

const item: GoProMediaItem = {
  filename: 'GX010123.MP4',
  directory: '100GOPRO',
  size: 100,
  createdAt: '2026-12-30T00:00:00.000Z',
  type: 'video',
  thumbnailUrl: 'http://10.5.5.9:8080/thumb',
  downloadUrl: 'http://10.5.5.9:8080/videos/DCIM/100GOPRO/GX010123.MP4',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockDownloadAsync.mockResolvedValue({ uri: 'file:///cache/gopro_GX010123.MP4' });
  mockCreateDownloadTask.mockImplementation(
    (_url: string, _dest: unknown, options?: { onProgress?: (p: unknown) => void }) => {
      options?.onProgress?.({ bytesWritten: 25, totalBytes: 100 });
      options?.onProgress?.({ bytesWritten: 10, totalBytes: -1 });
      return { downloadAsync: mockDownloadAsync };
    }
  );
});

it('downloads a GoPro clip through File.createDownloadTask into Paths.cache with progress', async () => {
  const onProgress = jest.fn();
  await expect(downloadGoProClip(item, onProgress)).resolves.toBe(
    'file:///cache/gopro_GX010123.MP4'
  );
  expect(mockCreateDownloadTask).toHaveBeenCalledWith(
    item.downloadUrl,
    expect.objectContaining({ uri: 'file:///cache/gopro_GX010123.MP4' }),
    expect.objectContaining({ onProgress: expect.any(Function) })
  );
  expect(onProgress).toHaveBeenCalledTimes(1);
  expect(onProgress).toHaveBeenCalledWith(0.25);
});

it('returns null instead of throwing when the download fails', async () => {
  mockDownloadAsync.mockRejectedValueOnce(new Error('camera unreachable'));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  await expect(downloadGoProClip(item)).resolves.toBeNull();
});
