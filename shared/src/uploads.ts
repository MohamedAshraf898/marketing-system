// Upload rules shared by the API (enforcement) and the web app (early feedback).
// The API is the only place these are *enforced*.

export const ALLOWED_UPLOADS: Record<string, string[]> = {
  // extension -> allowed MIME types
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.gif': ['image/gif'],
  '.webp': ['image/webp'],
  '.pdf': ['application/pdf'],
  '.mp4': ['video/mp4', 'audio/mp4'],
  '.mov': ['video/quicktime'],
  '.webm': ['video/webm', 'audio/webm'],
  '.mp3': ['audio/mpeg', 'audio/mp3'],
  // audio (voice messages: Chrome/Firefox record webm/ogg, Safari records mp4 -> .m4a)
  '.m4a': ['audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac'],
  '.aac': ['audio/aac', 'audio/x-aac'],
  '.ogg': ['audio/ogg', 'application/ogg'],
  '.oga': ['audio/ogg'],
  '.opus': ['audio/ogg', 'audio/opus'],
  '.wav': ['audio/wav', 'audio/x-wav', 'audio/wave'],
  '.txt': ['text/plain'],
  '.csv': ['text/csv', 'application/vnd.ms-excel', 'text/plain'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.xls': ['application/vnd.ms-excel'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.ppt': ['application/vnd.ms-powerpoint'],
  '.pptx': ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  '.zip': ['application/zip', 'application/x-zip-compressed'],
};

/** Types the browser may render inline (previews). Everything else is forced to download. */
export const INLINE_SAFE_MIME = [
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'video/mp4', 'video/webm',
  'audio/webm', 'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/opus', 'audio/aac', 'audio/x-aac', 'audio/wav', 'audio/x-wav', 'audio/wave',
];

/** Audio types a voice message may have (codec parameters stripped). */
export const AUDIO_MIME = ['audio/webm', 'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/opus', 'audio/aac', 'audio/x-aac', 'audio/wav', 'audio/x-wav', 'audio/wave'];

export const ACCEPT_ATTR = Object.keys(ALLOWED_UPLOADS).join(',');
