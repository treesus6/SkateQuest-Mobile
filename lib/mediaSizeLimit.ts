// Supabase Free's global 50 MB ceiling applies even when a bucket advertises
// a larger limit. Match the conservative decimal limit used by SkateTV uploads.
const MAX_MEDIA_BYTES = 50_000_000;

export function checkMediaUploadSize(size: number, metadataOnly = false): void {
  if (size > MAX_MEDIA_BYTES) {
    throw new Error('Choose media no larger than 50 MB. Trim or compress the file and try again.');
  }
  // Some native providers cannot report a size until the file is read.
  // The actual payload must always be nonempty and have a valid length.
  if (!metadataOnly && (!Number.isSafeInteger(size) || size <= 0)) {
    throw new Error('The selected media is empty or unreadable. Please select it again.');
  }
}
