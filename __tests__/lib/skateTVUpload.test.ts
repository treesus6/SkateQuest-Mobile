import { Platform } from 'react-native';
import { uploadSkateTVClip, uploadQuestProof, postSkateTVClip } from '../../lib/uploadMedia';

const mockUpload = jest.fn().mockResolvedValue({ data: {}, error: null });
const mockRemove = jest.fn().mockImplementation(async ([name]: string[]) => ({ data: [{ name }], error: null }));
const mockInsert = jest.fn().mockResolvedValue({ error: null });
const mockRead = jest.fn();
const mockBytes = jest.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));
jest.mock('expo-file-system', () => ({ File: jest.fn(() => ({ bytes: mockBytes })) }));
jest.mock('../../lib/supabase', () => ({
  supabase: { from: jest.fn(() => ({ insert: mockInsert, select: () => ({ match: (criteria: unknown) => ({ maybeSingle: () => mockRead(criteria) }) }) })), storage: { from: jest.fn(() => ({
    upload: mockUpload,
    remove: mockRemove,
    getPublicUrl: (path: string) => ({ data: { publicUrl: 'https://example.test/' + path } }),
  })) } },
}));

describe('SkateTV upload contract', () => {
  const originalOS = Platform.OS;
  const originalFetch = global.fetch;
  beforeEach(() => {
    jest.clearAllMocks();
    mockRead.mockImplementation(async criteria => ({ data: { ...criteria, id: 'created' }, error: null }));
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    global.fetch = originalFetch;
  });

  it('uses the actual WebM video MIME on Android', async () => {
    await uploadSkateTVClip('file:///clip.webm', 'owner');
    expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/^clips\/owner\/.*\.webm$/), expect.any(Uint8Array), { contentType: 'video/webm', upsert: false });
  });

  it('does not upload a photo into the video feed', async () => {
    const response = await uploadSkateTVClip('file:///photo.jpg', 'owner');
    expect(response.url).toBeNull();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('does not guess a video MIME for an unsupported Android file', async () => {
    const response = await uploadSkateTVClip('file:///clip.3gp', 'owner');
    expect(response.url).toBeNull();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('uses picker metadata when a native URI has no extension', async () => {
    await uploadSkateTVClip('content://media/123', 'owner', { mimeType: 'video/quicktime', fileName: 'IMG_0321.MOV' });
    expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/\.mov$/), expect.any(Uint8Array), { contentType: 'video/quicktime', upsert: false });
  });

  it('preserves an iPhone MOV browser Blob and its MIME', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    const blob = new Blob(['video bytes'], { type: 'video/quicktime' });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => blob }) as typeof fetch;
    await uploadSkateTVClip('blob:https://example.test/opaque', 'owner');
    expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/\.mov$/), blob, { contentType: 'video/quicktime', upsert: false });
    expect(mockBytes).not.toHaveBeenCalled();
  });

  it('uses the selected filename for a generic browser Blob', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    const blob = new Blob(['video bytes'], { type: 'application/octet-stream' });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => blob }) as typeof fetch;
    await uploadSkateTVClip('blob:https://example.test/opaque', 'owner', { fileName: 'clip.mp4' });
    expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/\.mp4$/), blob, { contentType: 'video/mp4', upsert: false });
  });

  it('does not relabel a declared photo as video based on the filename', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['photo'], { type: 'image/jpeg' }) }) as typeof fetch;
    expect((await uploadSkateTVClip('blob:https://example.test/opaque', 'owner', { fileName: 'clip.mp4' })).url).toBeNull();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('does not alter legacy quest photo upload behavior', async () => {
    await uploadQuestProof('file:///photo.jpg', 'quest', 'owner');
    expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/^quest-quest\/owner\/.*\.jpg$/), expect.any(Uint8Array), { contentType: 'image/jpeg', upsert: false });
  });

  const details = { title: 'Test', trick_name: null, park_name: null };
  it('rejects oversized picker files before reading bytes', async () => {
    const asset = { fileName: 'large.mp4', fileSize: 50000001 };
    const result = await uploadSkateTVClip('file:///large.mp4', 'owner', asset);
    expect(result.error).toContain('50 MB');
    expect(mockBytes).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('accepts a picker at the application size limit', async () => {
    const result = await uploadSkateTVClip('file:///clip.mp4', 'owner', { fileSize: 50000000 });
    expect(result.error).toBeNull();
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  it('rejects oversized browser picker metadata before fetching the Blob', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    global.fetch = jest.fn() as typeof fetch;
    const result = await uploadSkateTVClip('blob:https://example.test/opaque', 'owner', { fileSize: 50000001 });
    expect(result.error).toContain('50 MB');
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('rejects an empty native read before upload', async () => {
    mockBytes.mockResolvedValueOnce(new Uint8Array(0));
    expect((await uploadSkateTVClip('file:///clip.mp4', 'owner')).url).toBeNull();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('checks browser Blob size even without picker metadata', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    const blob = { type: 'video/mp4', size: 50000001 };
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => blob }) as typeof fetch;
    expect((await uploadSkateTVClip('blob:https://example.test/opaque', 'owner')).error).toContain('50 MB');
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('does not promise cleanup when storage removed no objects', async () => {
    mockInsert.mockResolvedValueOnce({ error: { code: '42501' } });
    mockRemove.mockResolvedValueOnce({ data: [], error: null });
    expect((await postSkateTVClip('file:///clip.mp4', 'owner', details)).error).toContain('could not be cleaned up');
  });

  it('withholds success when an insert cannot be read back by its owner', async () => {
    mockRead.mockResolvedValueOnce({ data: null, error: null });
    const result = await postSkateTVClip('file:///clip.mp4', 'owner', details);
    expect(result.error).toContain('Refresh');
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('posts the actual URL with the signed-in owner and zero counters', async () => {
    mockInsert.mockResolvedValueOnce({ error: null });
    expect(await postSkateTVClip('file:///clip.mp4', 'owner', details)).toEqual({ error: null });
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({
      user_id: 'owner', video_url: expect.stringContaining('/clips/owner/'), featured: false, likes: 0, views: 0,
    }));
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('cleans up the exact object after a definitive RLS rejection', async () => {
    mockInsert.mockResolvedValueOnce({ error: { code: '42501' } });
    expect((await postSkateTVClip('file:///clip.mp4', 'owner', details)).error).toContain('removed');
    expect(mockRemove).toHaveBeenCalledWith([mockUpload.mock.calls[0][0]]);
  });

  it('never deletes media when the insert response is ambiguous', async () => {
    mockInsert.mockRejectedValueOnce(new Error('network timeout'));
    expect((await postSkateTVClip('file:///clip.mp4', 'owner', details)).error).toContain('Refresh');
    expect(mockRemove).not.toHaveBeenCalled();
  });
});
