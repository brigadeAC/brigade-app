// Messaging: preparing and uploading photos, videos and voice notes for a chat.
import { getToken } from "@/api/base44Client";

export const VIDEO_MAX_BYTES = 100 * 1024 * 1024;
export const VIDEO_MAX_SECONDS = 130;
export const VOICE_MAX_SECONDS = 300;

// Shrink big photos before upload (keeps GIFs as they are).
export async function shrinkImage(file, maxSide = 2048, quality = 0.85) {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)) return { file };
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    if (scale === 1 && file.size < 1.5 * 1024 * 1024 && /jpe?g/i.test(file.type)) return { file, width: w, height: h };
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", quality));
    if (!blob) return { file, width: w, height: h };
    return { file: new File([blob], (file.name || "photo").replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }), width: w, height: h };
  } catch {
    return { file };
  }
}

export function videoInfo(file) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    const url = URL.createObjectURL(file);
    const done = (info) => { URL.revokeObjectURL(url); resolve(info); };
    v.onloadedmetadata = () => done({ duration: v.duration, width: v.videoWidth, height: v.videoHeight });
    v.onerror = () => done({});
    v.src = url;
  });
}

// Upload one file into a chat. onProgress(0..1). Resolves { key, kind, type, size } or throws Error(message).
export function uploadChatFile(conversationId, file, onProgress) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("conversation_id", conversationId);
    form.append("file", file, file.name || "file");
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/chat/upload");
    const token = getToken();
    if (token) xhr.setRequestHeader("authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not json */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.key) resolve(data);
      else reject(new Error(data.error || data.message || "Upload failed. Try again."));
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection."));
    xhr.send(form);
  });
}

// Best recording format this browser supports (iPhone records audio/mp4, others webm/opus).
export function voiceMimeType() {
  if (typeof MediaRecorder === "undefined") return null;
  for (const t of ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported?.(t)) return t;
  }
  return "";
}

export const fmtDuration = (s) => {
  s = Math.max(0, Math.round(s || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
