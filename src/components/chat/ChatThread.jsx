// Messaging: the list of messages in one chat.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MoreHorizontal, Pencil, Trash2, Flag, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtDuration } from "./chatMedia";

const QUICK = ["👍", "❤️", "😂", "🔥", "💪", "😮"];

const dayLabel = (iso) => {
  const d = new Date(iso);
  const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
};
const timeLabel = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function Attachment({ a, mine }) {
  if (a.kind === "image") {
    return (
      <a href={a.url} target="_blank" rel="noreferrer" className="block">
        <img src={a.url} alt="Photo" loading="lazy" className="rounded-xl max-h-80 max-w-full object-cover bg-muted" style={a.width && a.height ? { aspectRatio: `${a.width} / ${a.height}` } : undefined} />
      </a>
    );
  }
  if (a.kind === "video") {
    return <video src={a.url} controls playsInline preload="metadata" className="rounded-xl max-h-80 max-w-full bg-black" />;
  }
  if (a.kind === "audio") {
    return (
      <div className={cn("flex items-center gap-2 rounded-xl px-2 py-1", mine ? "bg-primary-foreground/10" : "bg-background/60")}>
        <audio src={a.url} controls preload="metadata" className="h-9 max-w-[240px]" />
        {a.duration ? <span className="text-[11px] opacity-70">{fmtDuration(a.duration)}</span> : null}
      </div>
    );
  }
  return null;
}

export default function ChatThread({ data, meId, onLoadOlder, loadingOlder, onEdit, onDelete, onReact, onReport, readOnly }) {
  const { messages = [], conversation, can_moderate: canModerate } = data || {};
  const box = useRef(null);
  const atBottom = useRef(true);
  const lastCount = useRef(0);
  const firstId = useRef(null);
  const prevHeight = useRef(0);
  const [editing, setEditing] = useState(null); // { id, text }

  // Stick to the bottom for new messages; keep position when older ones load above.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const newFirst = messages[0]?.id;
    if (firstId.current && newFirst !== firstId.current && messages.length > lastCount.current && prevHeight.current) {
      el.scrollTop = el.scrollHeight - prevHeight.current + el.scrollTop;
    } else if (atBottom.current || lastCount.current === 0) {
      el.scrollTop = el.scrollHeight;
    }
    firstId.current = newFirst; lastCount.current = messages.length; prevHeight.current = el.scrollHeight;
  }, [messages]);
  useEffect(() => { atBottom.current = true; lastCount.current = 0; firstId.current = null; }, [conversation?.id]);

  const onScroll = () => {
    const el = box.current;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    prevHeight.current = el.scrollHeight;
    if (el.scrollTop < 60 && data?.has_more && !loadingOlder) onLoadOlder?.();
  };

  const isGroup = conversation?.kind === "group";
  const others = (conversation?.members || []).filter((m) => m.id !== meId);
  const myLast = [...messages].reverse().find((m) => m.sender_id === meId && !m.deleted);
  let seen = "";
  if (myLast) {
    const readers = others.filter((m) => m.last_read_at && m.last_read_at >= myLast.created_date);
    if (!isGroup && readers.length) seen = "Seen";
    else if (isGroup && readers.length) seen = `Seen by ${readers.length}`;
  }
  const names = Object.fromEntries((conversation?.members || []).map((m) => [m.id, m.name]));

  return (
    <div ref={box} onScroll={onScroll} className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-1">
      {data?.has_more && (
        <div className="text-center py-2">
          {loadingOlder ? <Loader2 className="w-4 h-4 animate-spin inline" /> : <button className="text-xs text-muted-foreground underline" onClick={onLoadOlder}>Load earlier messages</button>}
        </div>
      )}
      {messages.length === 0 && <p className="text-center text-sm text-muted-foreground py-10">No messages yet. Say hi 👋</p>}
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const mine = m.sender_id === meId;
        const newDay = !prev || new Date(prev.created_date).toDateString() !== new Date(m.created_date).toDateString();
        const grouped = prev && !newDay && prev.sender_id === m.sender_id && Date.parse(m.created_date) - Date.parse(prev.created_date) < 5 * 60000;
        const rx = Object.entries(m.reactions || {}).filter(([, ids]) => ids.length);
        const canDelete = !m.deleted && (mine || canModerate);
        return (
          <React.Fragment key={m.id}>
            {newDay && <div className="text-center text-[11px] text-muted-foreground py-2">{dayLabel(m.created_date)}</div>}
            <div className={cn("group flex items-end gap-1", mine ? "justify-end" : "justify-start", !grouped && "pt-2")}>
              {mine && !m.deleted && !readOnly && (
                <MessageMenu m={m} mine canDelete={canDelete} onEdit={() => setEditing({ id: m.id, text: m.body })} onDelete={onDelete} onReact={onReact} onReport={onReport} />
              )}
              <div className={cn("max-w-[80%] sm:max-w-[65%] flex flex-col", mine ? "items-end" : "items-start")}>
                {!mine && isGroup && !grouped && <span className="text-[11px] text-muted-foreground px-1 mb-0.5">{m.sender_name || names[m.sender_id]}</span>}
                {m.deleted ? (
                  <div className="rounded-2xl px-3 py-2 text-sm italic text-muted-foreground border border-border">Message deleted</div>
                ) : editing?.id === m.id ? (
                  <div className="w-72 max-w-full space-y-1">
                    <Textarea value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} rows={2} autoFocus />
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                      <Button size="sm" onClick={async () => { if (await onEdit(m.id, editing.text)) setEditing(null); }}>Save</Button>
                    </div>
                  </div>
                ) : (
                  <>
                    {m.attachments?.length > 0 && (
                      <div className={cn("flex flex-col gap-1 mb-1", mine ? "items-end" : "items-start")}>
                        {m.attachments.map((a) => <Attachment key={a.key} a={a} mine={mine} />)}
                      </div>
                    )}
                    {m.body && (
                      <div className={cn("rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words", mine ? "bg-primary text-primary-foreground rounded-br-md" : "bg-muted text-foreground rounded-bl-md")}>
                        {m.body}
                      </div>
                    )}
                  </>
                )}
                {rx.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-0.5">
                    {rx.map(([e, ids]) => (
                      <button key={e} disabled={readOnly} onClick={() => onReact(m.id, e)} title={ids.map((id) => names[id] || "Someone").join(", ")}
                        className={cn("text-xs rounded-full px-1.5 py-0.5 border", ids.includes(meId) ? "border-primary bg-primary/10" : "border-border bg-background")}>
                        {e} {ids.length > 1 ? ids.length : ""}
                      </button>
                    ))}
                  </div>
                )}
                {(!messages[i + 1] || messages[i + 1].sender_id !== m.sender_id || Date.parse(messages[i + 1].created_date) - Date.parse(m.created_date) >= 5 * 60000) && (
                  <span className="text-[10px] text-muted-foreground px-1 mt-0.5">
                    {timeLabel(m.created_date)}{m.edited_date && !m.deleted ? " · edited" : ""}{myLast?.id === m.id && seen ? ` · ${seen}` : ""}
                  </span>
                )}
              </div>
              {!mine && !m.deleted && !readOnly && (
                <MessageMenu m={m} canDelete={canDelete} onDelete={onDelete} onReact={onReact} onReport={onReport} />
              )}
            </div>
          </React.Fragment>
        );
      })}
      {conversation?.typing?.length > 0 && (
        <p className="text-xs text-muted-foreground px-1 pt-1">{conversation.typing.join(", ")} {conversation.typing.length > 1 ? "are" : "is"} typing…</p>
      )}
    </div>
  );
}

function MessageMenu({ m, mine, canDelete, onEdit, onDelete, onReact, onReport }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="opacity-60 sm:opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-muted" aria-label="Message options">
          <MoreHorizontal className="w-4 h-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={mine ? "end" : "start"}>
        <div className="flex gap-1 px-1 py-1">
          {QUICK.map((e) => (
            <button key={e} className="text-lg hover:scale-125 transition-transform px-0.5" onClick={() => onReact(m.id, e)} aria-label={`React ${e}`}>{e}</button>
          ))}
        </div>
        <DropdownMenuSeparator />
        {mine && m.body !== undefined && <DropdownMenuItem onClick={onEdit}><Pencil className="w-4 h-4 mr-2" />Edit</DropdownMenuItem>}
        {canDelete && <DropdownMenuItem className="text-red-600" onClick={() => onDelete(m.id)}><Trash2 className="w-4 h-4 mr-2" />Delete</DropdownMenuItem>}
        {!mine && <DropdownMenuItem onClick={() => onReport(m.id)}><Flag className="w-4 h-4 mr-2" />Report</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
