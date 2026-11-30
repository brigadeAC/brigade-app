// Messaging: text box with photo/video attach and voice recording.
import React, { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Paperclip, Mic, Send, X, Trash2, Loader2, Film } from "lucide-react";
import { toast } from "sonner";
import { shrinkImage, videoInfo, uploadChatFile, voiceMimeType, fmtDuration, VIDEO_MAX_BYTES, VIDEO_MAX_SECONDS, VOICE_MAX_SECONDS } from "./chatMedia";

export default function ChatComposer({ conversationId, onSend, onTyping, disabled }) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState([]); // { id, file, preview, kind, progress, uploaded?, error?, width, height, duration }
  const [sending, setSending] = useState(false);
  const [rec, setRec] = useState(null); // { recorder, stream, start, seconds }
  const fileRef = useRef(null);
  const chunks = useRef([]);
  const lastTyping = useRef(0);
  const taRef = useRef(null);

  useEffect(() => () => { pending.forEach((p) => p.preview && URL.revokeObjectURL(p.preview)); }, []);  
  useEffect(() => { setText(""); setPending([]); }, [conversationId]);
  useEffect(() => {
    if (!rec) return undefined;
    const t = setInterval(() => {
      setRec((r) => (r ? { ...r, seconds: (Date.now() - r.start) / 1000 } : r));
    }, 250);
    return () => clearInterval(t);
  }, [rec?.start]);  
  useEffect(() => { if (rec && rec.seconds >= VOICE_MAX_SECONDS) stopRecording(true); }, [rec?.seconds]);  

  const typing = (v) => {
    setText(v);
    const now = Date.now();
    if (v && now - lastTyping.current > 3000) { lastTyping.current = now; onTyping?.(); }
  };

  const startUpload = (item) => {
    uploadChatFile(conversationId, item.file, (p) => setPending((list) => list.map((x) => (x.id === item.id ? { ...x, progress: p } : x))))
      .then((res) => setPending((list) => list.map((x) => (x.id === item.id ? { ...x, uploaded: res, progress: 1 } : x))))
      .catch((e) => setPending((list) => list.map((x) => (x.id === item.id ? { ...x, error: e.message } : x))));
  };

  const addFiles = async (files) => {
    for (const raw of Array.from(files || []).slice(0, 10 - pending.length)) {
      let item = { id: Math.random().toString(36).slice(2), progress: 0 };
      if (raw.type.startsWith("image/")) {
        const s = await shrinkImage(raw);
        item = { ...item, file: s.file, kind: "image", width: s.width, height: s.height };
      } else if (raw.type.startsWith("video/")) {
        if (raw.size > VIDEO_MAX_BYTES) { toast.error("Videos can be up to 100 MB (about 2 minutes)."); continue; }
        const info = await videoInfo(raw);
        if (info.duration && info.duration > VIDEO_MAX_SECONDS) { toast.error("Videos can be up to 2 minutes long."); continue; }
        item = { ...item, file: raw, kind: "video", duration: info.duration, width: info.width, height: info.height };
      } else { toast.error("You can send photos, videos and voice messages."); continue; }
      item.preview = URL.createObjectURL(item.file);
      setPending((list) => [...list, item]);
      startUpload(item);
    }
  };

  const startRecording = async () => {
    const mime = voiceMimeType();
    if (mime === null || !navigator.mediaDevices?.getUserMedia) { toast.error("This browser can't record voice messages."); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunks.current = [];
      recorder.ondataavailable = (e) => { if (e.data?.size) chunks.current.push(e.data); };
      recorder.start(250);
      setRec({ recorder, stream, start: Date.now(), seconds: 0 });
    } catch {
      toast.error("Allow the microphone to record a voice message.");
    }
  };

  const stopRecording = (keep) => {
    if (!rec) return;
    const { recorder, stream, start } = rec;
    const seconds = (Date.now() - start) / 1000;
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      if (!keep || seconds < 0.8) return;
      const type = (recorder.mimeType || "audio/webm").split(";")[0];
      const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
      const file = new File(chunks.current, `voice.${ext}`, { type });
      setSending(true);
      try {
        const up = await uploadChatFile(conversationId, file);
        await onSend("", [{ key: up.key, duration: Math.round(seconds) }]);
      } catch (e) {
        toast.error(e.message || "Couldn't send the voice message.");
      } finally { setSending(false); }
    };
    recorder.stop();
    setRec(null);
  };

  const send = async () => {
    const body = text.trim();
    if (pending.some((p) => !p.uploaded && !p.error)) { toast.message("Still uploading, one moment."); return; }
    const ready = pending.filter((p) => p.uploaded);
    if (!body && !ready.length) return;
    setSending(true);
    try {
      const ok = await onSend(body, ready.map((p) => ({ key: p.uploaded.key, width: p.width, height: p.height, duration: p.duration })));
      if (ok !== false) {
        setText("");
        pending.forEach((p) => p.preview && URL.revokeObjectURL(p.preview));
        setPending([]);
        taRef.current?.focus();
      }
    } finally { setSending(false); }
  };

  if (rec) {
    return (
      <div className="flex items-center gap-3 p-3 border-t border-border">
        <Button variant="ghost" size="icon" onClick={() => stopRecording(false)} aria-label="Cancel recording"><Trash2 className="w-5 h-5" /></Button>
        <div className="flex-1 flex items-center gap-2 text-sm">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
          Recording {fmtDuration(rec.seconds)}
          <span className="text-muted-foreground text-xs">(max {fmtDuration(VOICE_MAX_SECONDS)})</span>
        </div>
        <Button size="icon" className="rounded-full" onClick={() => stopRecording(true)} aria-label="Send voice message"><Send className="w-4 h-4" /></Button>
      </div>
    );
  }

  return (
    <div className="border-t border-border p-2 sm:p-3">
      {pending.length > 0 && (
        <div className="flex gap-2 mb-2 overflow-x-auto pb-1">
          {pending.map((p) => (
            <div key={p.id} className="relative w-20 h-20 rounded-lg overflow-hidden bg-muted shrink-0">
              {p.kind === "image" ? <img src={p.preview} alt="" className="w-full h-full object-cover" /> : (
                <div className="w-full h-full flex items-center justify-center"><Film className="w-6 h-6 text-muted-foreground" /></div>
              )}
              {!p.uploaded && !p.error && (
                <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/30"><div className="h-full bg-primary" style={{ width: `${Math.round((p.progress || 0) * 100)}%` }} /></div>
              )}
              {p.error && <div className="absolute inset-0 bg-red-600/80 text-white text-[10px] p-1 leading-tight">{p.error}</div>}
              <button type="button" onClick={() => setPending((l) => l.filter((x) => x.id !== p.id))} className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-0.5" aria-label="Remove">
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-end gap-1.5">
        <input ref={fileRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        <Button variant="ghost" size="icon" disabled={disabled || sending} onClick={() => fileRef.current?.click()} aria-label="Add photo or video"><Paperclip className="w-5 h-5" /></Button>
        <Textarea
          ref={taRef}
          value={text}
          disabled={disabled}
          onChange={(e) => typing(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); send(); } }}
          placeholder="Message"
          rows={1}
          className="min-h-[40px] max-h-40 resize-none flex-1"
        />
        {text.trim() || pending.length ? (
          <Button size="icon" className="rounded-full shrink-0" disabled={disabled || sending} onClick={send} aria-label="Send">
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </Button>
        ) : (
          <Button size="icon" variant="secondary" className="rounded-full shrink-0" disabled={disabled || sending} onClick={startRecording} aria-label="Record a voice message">
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
          </Button>
        )}
      </div>
    </div>
  );
}

