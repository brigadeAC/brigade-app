// Messaging: everyone's inbox. Private chats and groups, with photos, videos and voice notes.
// Admins can also open any staff member's inbox (read only) and see reported chats.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MessageCircle, Search, ArrowLeft, Plus, Settings, Users, Info, Flag, BellOff, Eye, Video, CalendarPlus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { todayKey } from "@/lib/programs";
import ChatThread from "@/components/chat/ChatThread";
import ChatComposer from "@/components/chat/ChatComposer";
import { NewChatDialog, ChatInfoSheet, ChatSettingsDialog, ReportsDialog, ReportDialog } from "@/components/chat/ChatDialogs";
import ScheduleVideoModal from "@/components/video/ScheduleVideoModal";
import VideoCallRoom from "@/components/video/VideoCallRoom";

const call = async (name, payload) => (await base44.functions.invoke(name, payload)).data;
const initials = (n) => (n || "?").split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
const shortTime = (iso) => {
  if (!iso) return "";
  const d = new Date(iso); const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (now - d < 6 * 86400000) return d.toLocaleDateString(undefined, { weekday: "short" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

function mergeMessages(list, incoming, changed) {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of [...(changed || []), ...(incoming || [])]) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.created_date.localeCompare(b.created_date));
}

export default function Messages() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("c");
  const [asUser, setAsUser] = useState("me");
  const [q, setQ] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reportsOpen, setReportsOpen] = useState(false);
  const [reportMsg, setReportMsg] = useState(null);
  const qc = useQueryClient();

  const select = useCallback((id) => {
    const next = new URLSearchParams(params);
    if (id) next.set("c", id); else next.delete("c");
    setParams(next, { replace: false });
  }, [params, setParams]);

  const inboxQ = useQuery({
    queryKey: ["chatInbox", asUser],
    queryFn: () => call("chatInbox", asUser === "me" ? {} : { as_user_id: asUser }),
    refetchInterval: 10000,
  });
  const inbox = inboxQ.data;
  const me = inbox?.me;
  const conversations = useMemo(() => (inbox?.conversations || []).filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || c.members.some((m) => m.name.toLowerCase().includes(q.toLowerCase()))), [inbox, q]);

  // ---- the open chat ----
  const [thread, setThread] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const threadRef = useRef(null);
  threadRef.current = thread;
  const load = useCallback(async (id) => {
    const r = await call("chatMessages", { conversation_id: id });
    if (!r.success) { toast.error(r.error || "Couldn't open that chat."); select(null); return; }
    setThread({ ...r, since: r.server_time });
    qc.invalidateQueries({ queryKey: ["unreadMessages"] });
    qc.invalidateQueries({ queryKey: ["chatInbox"] });
  }, [qc, select]);
  useEffect(() => { setThread(null); if (selected) load(selected); }, [selected, load]);

  // Poll for new messages, edits, reactions and typing while a chat is open.
  useEffect(() => {
    if (!selected) return undefined;
    let stop = false;
    const tick = async () => {
      const t = threadRef.current;
      if (!t || t.conversation.id !== selected || document.hidden) return;
      const last = t.messages.at(-1)?.created_date || "0";
      const r = await call("chatMessages", { conversation_id: selected, after: last, since_change: t.since, mark_read: !t.viewer });
      if (stop || !r.success) return;
      setThread((cur) => (cur && cur.conversation.id === selected ? {
        ...cur, ...r, messages: mergeMessages(cur.messages, r.messages, r.changed), has_more: cur.has_more, since: r.server_time,
      } : cur));
      if (r.messages.length) { qc.invalidateQueries({ queryKey: ["unreadMessages"] }); qc.invalidateQueries({ queryKey: ["chatInbox"] }); }
    };
    const t = setInterval(tick, 3000);
    return () => { stop = true; clearInterval(t); };
  }, [selected, qc]);

  const loadOlder = async () => {
    if (!thread?.messages.length) return;
    setLoadingOlder(true);
    const r = await call("chatMessages", { conversation_id: thread.conversation.id, before: thread.messages[0].created_date, mark_read: false });
    setLoadingOlder(false);
    if (r.success) setThread((cur) => ({ ...cur, messages: mergeMessages(cur.messages, r.messages), has_more: r.has_more }));
  };
  const onSend = async (text, attachments) => {
    const r = await call("chatSend", { conversation_id: thread.conversation.id, text, attachments });
    if (!r.success) { toast.error(r.error || "Couldn't send."); return false; }
    setThread((cur) => ({ ...cur, messages: mergeMessages(cur.messages, [r.message]) }));
    qc.invalidateQueries({ queryKey: ["chatInbox"] });
    return true;
  };
  const patch = async (name, payload) => {
    const r = await call(name, payload);
    if (!r.success) { toast.error(r.error || "That didn't work."); return false; }
    setThread((cur) => ({ ...cur, messages: mergeMessages(cur.messages, [r.message]) }));
    return true;
  };

  // ---- video calls for personal training chats (staff <-> member) ----
  const conv = thread?.conversation;
  const ptPair = conv?.kind === "dm" && me && !thread.viewer && (me.staff !== conv.other_is_staff);
  const { data: video } = useQuery({
    queryKey: ["chatVideo", conv?.id, me?.id],
    enabled: !!ptPair,
    refetchInterval: 60000,
    queryFn: async () => {
      const memberId = me.staff ? conv.other_id : me.id;
      const staffId = me.staff ? me.id : conv.other_id;
      const clients = await base44.entities.Client.filter({ user_id: memberId });
      const client = clients[0];
      if (!client) return { client: null, upcoming: [] };
      const sessions = await base44.entities.Session.filter({ client_id: client.id, trainer_id: staffId, type: "video_call", status: "scheduled" });
      return { client, upcoming: sessions.filter((s) => String(s.date || "").slice(0, 10) >= todayKey()).sort((a, b) => String(a.date).localeCompare(String(b.date))) };
    },
  });
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [room, setRoom] = useState(null);
  const videoBlock = ptPair && video ? (
    <div className="space-y-2">
      {video.upcoming?.[0] && (
        <Button className="w-full" onClick={() => setRoom(video.upcoming[0].video_room_id)}><Video className="w-4 h-4 mr-2" />Join video call ({video.upcoming[0].date} {video.upcoming[0].start_time})</Button>
      )}
      {me.staff && video.client && <Button variant="outline" className="w-full" onClick={() => setScheduleOpen(true)}><CalendarPlus className="w-4 h-4 mr-2" />Schedule a video call</Button>}
    </div>
  ) : null;

  const viewingName = inbox?.viewing?.name;
  const showList = !selected;

  return (
    <div className="h-[calc(100dvh-120px)] sm:h-[calc(100dvh-140px)] lg:h-[calc(100vh-8rem)] flex gap-4">
      {/* Inbox */}
      <div className={cn("w-full lg:w-80 xl:w-96 shrink-0 flex flex-col rounded-2xl border border-border bg-card overflow-hidden", !showList && "hidden lg:flex")}>
        <div className="p-3 border-b border-border space-y-2">
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold flex-1">Messages</h1>
            {me?.admin && (
              <Button size="icon" variant="ghost" onClick={() => setReportsOpen(true)} aria-label="Reported chats" className="relative">
                <Flag className="w-4 h-4" />
                {inbox?.open_reports > 0 && <span className="absolute -top-0.5 -right-0.5 bg-red-600 text-white text-[10px] rounded-full min-w-4 h-4 px-1 flex items-center justify-center">{inbox.open_reports}</span>}
              </Button>
            )}
            <Button size="icon" variant="ghost" onClick={() => setSettingsOpen(true)} aria-label="Message settings"><Settings className="w-4 h-4" /></Button>
            {asUser === "me" && <Button size="sm" onClick={() => setNewOpen(true)}><Plus className="w-4 h-4 mr-1" />New</Button>}
          </div>
          {me?.admin && inbox?.staff?.length > 0 && (
            <Select value={asUser} onValueChange={(v) => { setAsUser(v); select(null); }}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="me">My inbox</SelectItem>
                {inbox.staff.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}&apos;s inbox</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {viewingName && <p className="text-[11px] text-muted-foreground flex items-center gap-1"><Eye className="w-3 h-3" />Viewing {viewingName}&apos;s chats. Read only.</p>}
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9 h-9" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {inboxQ.isLoading ? <div className="p-6 text-center"><Loader2 className="w-5 h-5 animate-spin inline" /></div> :
            conversations.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground space-y-3">
                <MessageCircle className="w-8 h-8 mx-auto opacity-40" />
                <p>{q ? "No chats match." : "No messages yet."}</p>
                {!q && asUser === "me" && <Button size="sm" onClick={() => setNewOpen(true)}>Start a conversation</Button>}
              </div>
            ) : conversations.map((c) => (
              <button key={c.id} onClick={() => select(c.id)} className={cn("w-full text-left flex items-center gap-3 px-3 py-3 border-b border-border/50 hover:bg-muted/60", selected === c.id && "bg-muted")}>
                <div className={cn("w-10 h-10 rounded-full flex items-center justify-center text-sm font-semibold shrink-0", c.kind === "group" ? "bg-primary/15 text-primary" : "bg-muted")}>
                  {c.kind === "group" ? <Users className="w-5 h-5" /> : initials(c.name)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1">
                    <span className={cn("truncate text-sm", c.unread ? "font-bold" : "font-medium")}>{c.name}</span>
                    {c.kind === "dm" && c.other_is_staff && <Badge variant="outline" className="text-[9px] px-1 py-0">Staff</Badge>}
                    {c.muted && <BellOff className="w-3 h-3 text-muted-foreground shrink-0" />}
                    <span className="ml-auto text-[11px] text-muted-foreground shrink-0">{shortTime(c.last_message_at)}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className={cn("truncate text-xs", c.unread ? "text-foreground" : "text-muted-foreground")}>
                      {c.last_preview ? `${c.kind === "group" || c.last_sender_name === "You" ? `${c.last_sender_name}: ` : ""}${c.last_preview}` : c.kind === "group" ? `${c.member_count} people` : "No messages yet"}
                    </span>
                    {c.unread > 0 && <span className="ml-auto bg-red-600 text-white text-[10px] rounded-full min-w-5 h-5 px-1.5 flex items-center justify-center shrink-0">{c.unread > 99 ? "99+" : c.unread}</span>}
                  </div>
                </div>
              </button>
            ))}
        </div>
      </div>

      {/* Chat */}
      <div className={cn("flex-1 flex flex-col rounded-2xl border border-border bg-card overflow-hidden min-w-0", showList && "hidden lg:flex")}>
        {!selected ? (
          <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground gap-2">
            <MessageCircle className="w-10 h-10 opacity-40" />
            <p className="text-sm">Pick a chat, or start a new one.</p>
          </div>
        ) : !thread ? (
          <div className="flex-1 flex items-center justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        ) : (
          <>
            <div className="flex items-center gap-2 px-2 sm:px-3 py-2 border-b border-border">
              <Button size="icon" variant="ghost" className="lg:hidden" onClick={() => select(null)} aria-label="Back to chats"><ArrowLeft className="w-5 h-5" /></Button>
              <div className={cn("w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0", conv.kind === "group" ? "bg-primary/15 text-primary" : "bg-muted")}>
                {conv.kind === "group" ? <Users className="w-4 h-4" /> : initials(conv.name)}
              </div>
              <button className="flex-1 min-w-0 text-left" onClick={() => setInfoOpen(true)}>
                <div className="font-semibold text-sm truncate">{conv.name}</div>
                <div className="text-[11px] text-muted-foreground truncate">
                  {conv.typing?.length ? `${conv.typing.join(", ")} typing…` : conv.kind === "group" ? conv.members.map((m) => m.name.split(" ")[0]).join(", ") : conv.other_is_staff ? "Staff" : "Member"}
                </div>
              </button>
              {ptPair && video?.upcoming?.[0] && <Button size="sm" onClick={() => setRoom(video.upcoming[0].video_room_id)}><Video className="w-4 h-4 sm:mr-1" /><span className="hidden sm:inline">Join call</span></Button>}
              <Button size="icon" variant="ghost" onClick={() => setInfoOpen(true)} aria-label="Chat details"><Info className="w-5 h-5" /></Button>
            </div>
            {thread.viewer && (
              <div className="text-xs bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-3 py-1.5 flex items-center gap-1">
                <Eye className="w-3.5 h-3.5" />You&apos;re viewing this chat as an admin. Only people in it can reply.{conv.reported ? " It was reported." : ""}
              </div>
            )}
            <ChatThread
              data={thread}
              meId={me?.id}
              readOnly={!thread.can_post && !thread.can_moderate}
              onLoadOlder={loadOlder}
              loadingOlder={loadingOlder}
              onEdit={(id, text) => patch("chatEdit", { message_id: id, text })}
              onDelete={(id) => patch("chatDelete", { message_id: id })}
              onReact={(id, emoji) => patch("chatReact", { message_id: id, emoji })}
              onReport={(id) => setReportMsg(id)}
            />
            {thread.can_post ? (
              <ChatComposer conversationId={conv.id} onSend={onSend} onTyping={() => call("chatTyping", { conversation_id: conv.id })} />
            ) : !thread.viewer && thread.post_problem ? (
              <p className="text-xs text-muted-foreground text-center p-3 border-t border-border">{thread.post_problem}</p>
            ) : null}
          </>
        )}
      </div>

      <NewChatDialog open={newOpen} onOpenChange={setNewOpen} onOpened={(id) => { qc.invalidateQueries({ queryKey: ["chatInbox"] }); select(id); }} />
      <ChatSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} isStaff={!!me?.staff} />
      {me?.admin && <ReportsDialog open={reportsOpen} onOpenChange={setReportsOpen} onOpenChat={(id) => { setAsUser("me"); select(id); }} />}
      {thread && (
        <ChatInfoSheet open={infoOpen} onOpenChange={setInfoOpen} data={thread} meId={me?.id} video={videoBlock}
          onChanged={() => { load(thread.conversation.id); qc.invalidateQueries({ queryKey: ["chatInbox"] }); }}
          onLeft={() => { setInfoOpen(false); select(null); qc.invalidateQueries({ queryKey: ["chatInbox"] }); }} />
      )}
      {thread && <ReportDialog open={!!reportMsg} onOpenChange={(v) => !v && setReportMsg(null)} conversationId={thread.conversation.id} messageId={reportMsg} />}
      {ptPair && video?.client && (
        <ScheduleVideoModal open={scheduleOpen} onOpenChange={setScheduleOpen} clientId={video.client.id} clientName={video.client.full_name} trainerId={me.id}
          onSuccess={() => { qc.invalidateQueries({ queryKey: ["chatVideo"] }); load(conv.id); }} />
      )}
      {room && <VideoCallRoom open={!!room} onOpenChange={(v) => !v && setRoom(null)} roomId={room} userName={me?.name} />}
    </div>
  );
}
