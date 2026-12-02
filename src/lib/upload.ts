import { getDownloadURL, ref, uploadBytesResumable } from "firebase/storage";
import { ACCEPTED_IMAGE_TYPES, ACCEPTED_VIDEO_TYPES } from "@shared/media";
import { MEDIA_MAX_BYTES, type ImageRef, type MediaFolder } from "@shared/schemas";
import { slugify } from "@shared/text";
import { storage } from "./firebase";
import { callAdmin } from "./api";

const MAX_DIMENSION = 2400;
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;

export class UploadError extends Error {}

/** Resizes large images and re-encodes them as WebP. GIFs and already-small files are left alone. */
export async function optimiseImage(file: File): Promise<{ blob: Blob; type: string; width: number | null; height: number | null }> {
  if (file.type === "image/gif" || typeof createImageBitmap === "undefined") return { blob: file, type: file.type, width: null, height: null };
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", 0.85));
  if (!blob || (scale === 1 && blob.size >= file.size)) return { blob: file, type: file.type, width, height };
  return { blob, type: "image/webp", width, height };
}

export function validateFile(file: File, allowVideo = false) {
  const isImage = ACCEPTED_IMAGE_TYPES.includes(file.type);
  const isVideo = allowVideo && ACCEPTED_VIDEO_TYPES.includes(file.type);
  if (!isImage && !isVideo) throw new UploadError(`${file.name}: use JPG, PNG, WebP, AVIF or GIF${allowVideo ? ", or MP4/WebM video" : ""}.`);
  if (isImage && file.size > MEDIA_MAX_BYTES * 3) throw new UploadError(`${file.name} is larger than 30 MB.`);
  if (isVideo && file.size > VIDEO_MAX_BYTES) throw new UploadError(`${file.name} is larger than 50 MB.`);
}

const EXT: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "image/avif": "avif", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm" };

/**
 * Optimises, uploads to Storage under `{folder}/{entityId}/…` and registers the asset in the
 * media library. Returns an ImageRef ready to store on a document.
 */
export async function uploadAsset(opts: {
  file: File;
  folder: MediaFolder;
  entityId?: string;
  alt?: string;
  allowVideo?: boolean;
  onProgress?: (pct: number) => void;
}): Promise<ImageRef & { contentType: string }> {
  validateFile(opts.file, opts.allowVideo);
  const isVideo = opts.file.type.startsWith("video/");
  const prepared = isVideo ? { blob: opts.file, type: opts.file.type, width: null, height: null } : await optimiseImage(opts.file);
  if (!isVideo && prepared.blob.size > MEDIA_MAX_BYTES) throw new UploadError(`${opts.file.name} is still over 10 MB after optimising. Use a smaller image.`);
  const base = slugify(opts.file.name.replace(/\.[^.]+$/, "")) || "asset";
  const path = `${opts.folder}/${slugify(opts.entityId ?? "") || "library"}/${Date.now()}-${base}.${EXT[prepared.type] ?? "bin"}`;
  const task = uploadBytesResumable(ref(storage, path), prepared.blob, {
    contentType: prepared.type,
    cacheControl: "public, max-age=31536000, immutable",
  });
  await new Promise<void>((resolve, reject) => {
    task.on("state_changed", (s) => opts.onProgress?.(Math.round((s.bytesTransferred / s.totalBytes) * 100)), reject, () => resolve());
  });
  const url = await getDownloadURL(task.snapshot.ref);
  await callAdmin("media.register", {
    path, url, folder: opts.folder, contentType: prepared.type, size: prepared.blob.size,
    width: prepared.width, height: prepared.height, label: opts.file.name.slice(0, 120), alt: opts.alt ?? "",
  });
  return { path, url, alt: opts.alt ?? "", contentType: prepared.type };
}
