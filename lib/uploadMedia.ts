import { supabase } from './supabase';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

export type UploadBucket = 'quest-proofs' | 'skatetv-clips' | 'user-avatars' | 'spot-photos';

export async function uploadMedia(
  uri: string,
  bucket: UploadBucket,
  folder: string,
  userId: string
): Promise<{ url: string | null; error: string | null }> {
  try {
    const webResponse = Platform.OS === 'web' ? await fetch(uri) : null;
    if (webResponse && !webResponse.ok) throw new Error('The selected proof could not be read.');
    const webBlob = webResponse ? await webResponse.blob() : null;
    const ext =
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
    const byteArray = webBlob ? null : await new File(uri).bytes();

    const { data: _data, error } = await supabase.storage
      .from(bucket)
      .upload(filename, webBlob ?? byteArray!, {
        contentType: webBlob?.type || contentType,
        upsert: false,
      });

    if (error) {
      console.error('Upload error:', error);
      return { url: null, error: error.message };
    }

    const { data: urlData } = supabase.storage.from(bucket).getPublicUrl(filename);
    return { url: urlData.publicUrl, error: null };
  } catch (err: any) {
    console.error('Upload failed:', err);
    return { url: null, error: err.message || 'Upload failed' };
  }
}

export async function uploadQuestProof(uri: string, questId: string, userId: string) {
  return uploadMedia(uri, 'quest-proofs', `quest-${questId}`, userId);
}

export async function uploadSkateTVClip(uri: string, userId: string) {
  return uploadMedia(uri, 'skatetv-clips', 'clips', userId);
}

export async function uploadAvatar(uri: string, userId: string) {
  return uploadMedia(uri, 'user-avatars', 'avatars', userId);
}

export async function uploadSpotPhoto(uri: string, spotId: string, userId: string) {
  return uploadMedia(uri, 'spot-photos', `spot-${spotId}`, userId);
}
