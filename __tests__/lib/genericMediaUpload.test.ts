import { Platform } from 'react-native';
import { uploadToStorage as nativeUpload } from '../../lib/mediaUpload';
import { uploadToStorage as webUpload } from '../../lib/mediaUpload.web';

const mockUpload = jest.fn().mockResolvedValue({ error: null });
const mockBytes = jest.fn();
let mockSize: number | null = 3;
jest.mock('expo-file-system', () => ({
  File: jest.fn(() => ({ size: mockSize, bytes: mockBytes })),
}));
jest.mock('../../lib/supabase', () => ({
  supabase: { storage: { from: jest.fn(() => ({
    upload: mockUpload,
    getPublicUrl: (path: string) => ({ data: { publicUrl: 'https://example.test/' + path } }),
  })) } },
}));

describe('generic media upload free project limit', () => {
  const originalOS = Platform.OS;
  const originalFetch = global.fetch;
  beforeEach(() => {
    jest.clearAllMocks();
    mockSize = 3;
    mockBytes.mockResolvedValue(new Uint8Array([1, 2, 3]));
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('rejects oversized Android video before reading the file or writing storage', async () => {
    mockSize = 50_000_001;
    await expect(nativeUpload('file:///clip.mp4', 'skatetv-clips', 'game_videos', 'owner')).rejects.toThrow('50 MB');
    expect(mockBytes).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('checks the actual native payload even if file metadata is stale', async () => {
    mockBytes.mockResolvedValue({ byteLength: 50_000_001 });
    await expect(nativeUpload('file:///clip.mp4', 'skatetv-clips', 'qr_proofs', 'owner')).rejects.toThrow('50 MB');
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('rejects an oversized browser Blob before upload or progress', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => ({ size: 50_000_001, type: 'video/mp4' }) });
    const progress = jest.fn();
    await expect(webUpload('blob:opaque', 'skatetv-clips', 'user_videos', 'owner', progress)).rejects.toThrow('50 MB');
    expect(mockUpload).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalled();
  });

  it('guards the shared module browser fallback without reading a native file', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => ({ size: 50_000_001, type: 'video/mp4' }) });
    await expect(nativeUpload('blob:opaque', 'skatetv-clips', 'game_videos', 'owner')).rejects.toThrow('50 MB');
    expect(mockBytes).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('preserves actual browser fallback Blob and MIME within the limit', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    const blob = { size: 50_000_000, type: 'video/mp4' };
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => blob });
    await expect(nativeUpload('blob:opaque', 'skatetv-clips', 'game_videos', 'owner')).resolves.toMatch(/game_videos/);
    expect(mockBytes).not.toHaveBeenCalled();
    expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/^game_videos\/owner\//), blob, { contentType: 'video/mp4', upsert: false });
  });

  it('allows a native provider with unknown metadata when actual bytes are valid', async () => {
    mockSize = null;
    await expect(nativeUpload('file:///clip.mp4', 'skatetv-clips', 'qr_proofs', 'owner')).resolves.toMatch(/qr_proofs/);
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  it('passes genuine small native bytes through the existing owner path', async () => {
    await expect(nativeUpload('file:///clip.mp4', 'skatetv-clips', 'game_videos', 'owner')).resolves.toMatch(/game_videos\/owner\/.*\.mp4$/);
    expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/^game_videos\/owner\//), new Uint8Array([1, 2, 3]), { contentType: 'video/mp4', upsert: false });
  });

  it('accepts the exact 50 MB browser boundary and preserves MIME and owner path', async () => {
    const blob = { size: 50_000_000, type: 'video/quicktime' };
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => blob });
    await expect(webUpload('blob:opaque', 'skatetv-clips', 'user_videos', 'owner')).resolves.toMatch(/user_videos\/owner\/.*\.mov$/);
    expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/^user_videos\/owner\//), blob, { contentType: 'video/quicktime', upsert: false });
  });

  it('rejects empty actual payloads before any storage write', async () => {
    mockBytes.mockResolvedValue(new Uint8Array());
    await expect(nativeUpload('file:///clip.mp4', 'skatetv-clips', 'qr_proofs', 'owner')).rejects.toThrow('empty');
    expect(mockUpload).not.toHaveBeenCalled();
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => ({ size: 0, type: 'video/mp4' }) });
    await expect(webUpload('blob:opaque', 'skatetv-clips', 'user_videos', 'owner')).rejects.toThrow('empty');
    expect(mockUpload).not.toHaveBeenCalled();
  });
});
