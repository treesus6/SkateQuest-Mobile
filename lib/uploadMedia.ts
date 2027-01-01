import { supabase } from './supabase';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

export type UploadBucket = 'quest-proofs' | 'skatetv-clips' | 'user-avatars' | 'spot-photos';

type PickedVideoMetadata = { mimeType?: string | null; fileName?: string | null; fileSize?: number };

// The hosted Free plan has a 50 MB global ceiling even when the bucket
// advertises 500 MiB. Use a conservative decimal byte limit on both clients.
// Check before loading native bytes and again on the actual payload.
const MAX_SKATETV_CLIP_BYTES = 50_000_000;
function checkClipSize(size?: number) {
  if (size === undefined) return;
  if (size > MAX_SKATETV_CLIP_BYTES) throw new Error('Choose a clip no larger than 50 MB. Trim or compress the video and try again.');
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('The clip is empty or unreadable. Please select it again.');
}

const skateTVVideoTypes: Record<string, { ext: string; mime: string }> = {
  'video/mp4': { ext: 'mp4', mime: 'video/mp4' },
  'video/x-m4v': { ext: 'm4v', mime: 'video/mp4' },
  'video/quicktime': { ext: 'mov', mime: 'video/quicktime' },
  'video/mov': { ext: 'mov', mime: 'video/mov' },
  'video/webm': { ext: 'webm', mime: 'video/webm' },
};

const skateTVExtensions: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm',
};

function skateTVFormat(uri: string, blobType?: string, metadata?: PickedVideoMetadata) {
  const declared = [blobType, metadata?.mimeType]
    .map(value => value?.split(';')[0].trim().toLowerCase())
    .find(value => value && value !== 'application/octet-stream');
  const ext = (metadata?.fileName || uri).split(/[?#]/)[0].split('.').pop()?.toLowerCase() || '';
  const key = declared || (Object.prototype.hasOwnProperty.call(skateTVExtensions, ext) ? skateTVExtensions[ext] : '');
  const format = Object.prototype.hasOwnProperty.call(skateTVVideoTypes, key) ? skateTVVideoTypes[key] : undefined;
  if (!format) throw new Error('Choose an MP4, MOV or WebM video. For the widest playback support, use H.264 MP4.');
  return format;
}

export async function uploadMedia(
  uri: string,
  bucket: UploadBucket,
  folder: string,
  userId: string,
  metadata?: PickedVideoMetadata
): Promise<{ url: string | null; error: string | null; path?: string }> {
  try {
    if (bucket === 'skatetv-clips') checkClipSize(metadata?.fileSize);
    const webResponse = Platform.OS === 'web' ? await fetch(uri) : null;
    if (webResponse && !webResponse.ok) throw new Error('The selected proof could not be read.');
    const webBlob = webResponse ? await webResponse.blob() : null;
    const videoFormat = bucket === 'skatetv-clips' ? skateTVFormat(uri, webBlob?.type, metadata) : null;
    const ext = videoFormat?.ext ||
      webBlob?.type.split('/')[1]?.replace('quicktime', 'mov') ||
      uri.split(/[?#]/)[0].split('.').pop()?.toLowerCase() ||
      'jpg';
    const filename = `${folder}/${userId}/${Date.now()}.${ext}`;

    const mimeTypes: Record<string, string> = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      mp4: 'video/mp4',
      mov: 'video/quicktime',
      m4v: 'video/mp4',
    };
    const contentType = mimeTypes[ext] || 'image/jpeg';

    // SDK 57: legacy readAsStringAsync throws at runtime; the new File API
    // returns the picked file's bytes directly (no base64 round-trip).
    const file = webBlob ? null : new File(uri);
    if (videoFormat && file?.size) checkClipSize(file.size);
    const byteArray = file ? await file.bytes() : null;
    if (videoFormat) checkClipSize(webBlob?.size ?? byteArray?.byteLength);

    const { data: _data, error } = await supabase.storage
      .from(bucket)
      .upload(filename, webBlob ?? byteArray!, {
        contentType: videoFormat?.mime || webBlob?.type || contentType,
        upsert: false,
      });

    if (error) {
      console.error('Upload error:', error);
      return { url: null, error: error.message };
    }

    const { data: urlData } = supabase.storage.from(bucket).getPublicUrl(filename);
    return { url: urlData.publicUrl, error: null, ...(videoFormat ? { path: filename } : {}) };
  } catch (err: any) {
    console.error('Upload failed:', err);
    return { url: null, error: err.message || 'Upload failed' };
  }
}

export async function uploadQuestProof(uri: string, questId: string, userId: string) {
  return uploadMedia(uri, 'quest-proofs', `quest-${questId}`, userId);
}

export async function uploadSkateTVClip(uri: string, userId: string, metadata?: PickedVideoMetadata) {
  return uploadMedia(uri, 'skatetv-clips', 'clips', userId, metadata);
}

// Delete only after a definitive database rejection. An interrupted HTTP response
// may hide a successful insert; deleting its media would break the live clip.
export async function postSkateTVClip(
  uri: string,
  userId: string,
  details: { title: string; trick_name: string | null; park_name: string | null },
  metadata?: PickedVideoMetadata
) {
  const upload = await uploadSkateTVClip(uri, userId, metadata);
  if (upload.error || !upload.url) return { error: upload.error || 'Video upload failed.' };
  const uncertain = 'Could not confirm the post. Refresh SkateTV before retrying to avoid a duplicate.';
  try {
    const { error } = await supabase.from('skatetv_clips').insert({
      ...details, user_id: userId, video_url: upload.url, thumbnail_url: null,
      likes: 0, views: 0, featured: false,
    });
    if (!error) {
      const { data: saved, error: readError } = await supabase
        .from('skatetv_clips')
        .select('id,user_id,video_url')
        .match({ user_id: userId, video_url: upload.url })
        .maybeSingle();
      if (readError || !saved?.id || saved.user_id !== userId || saved.video_url !== upload.url) {
        return { error: uncertain };
      }
      return { error: null };
    }
    if (upload.path && /^(22[A-Z0-9]{3}|23[A-Z0-9]{3}|42501)$/.test(error.code || '')) {
      const { data: removed, error: cleanupError } = await supabase.storage.from('skatetv-clips').remove([upload.path]);
      const verified = !cleanupError && removed?.some(item => item.name === upload.path);
      return { error: !verified ? 'Post rejected; uploaded video could not be cleaned up. Please contact support.' : 'Post rejected. Your uploaded video was removed; please try again.' };
    }
    return { error: uncertain };
  } catch {
    return { error: uncertain };
  }
}

export async function uploadAvatar(uri: string, userId: string) {
  return uploadMedia(uri, 'user-avatars', 'avatars', userId);
}

export async function uploadSpotPhoto(uri: string, spotId: string, userId: string) {
  return uploadMedia(uri, 'spot-photos', `spot-${spotId}`, userId);
}
