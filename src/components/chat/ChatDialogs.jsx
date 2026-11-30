// Messaging: new chat / new group, chat details, privacy settings, admin reports.
import React, { useEffect, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Search, Loader2, Shield, Crown, UserMinus, UserPlus, BellOff, Bell, LogOut, Flag, Ban } from "lucide-react";
import { toast } from "sonner";

const call = async (name, payload) => (await base44.functions.invoke(name, payload)).data;

function usePeople(q, purpose, enabled) {
  const [debounced, setDebounced] = useState(q);
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);
  return useQuery({
    queryKey: ["chatPeople", debounced, purpose],
    queryFn: async () => (await call("chatPeople", { q: debounced, purpose })).people || [],
    enabled,
  });
}

function PersonRow({ p, right, onClick }) {
  return (
    <div onClick={onClick} className={`flex items-center gap-3 px-2 py-2 rounded-lg ${onClick ? "hover:bg-muted cursor-pointer" : ""}`}>
      <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center text-xs font-semibold">{(p.name || "?").split(" ").map((x) => x[0]).slice(0, 2).join("")}</div>
      <div className="flex-1 min-w-0">
        <div className="text-sm truncate">{p.name}</div>
        {p.staff && <div className="text-[11px] text-muted-foreground">Staff</div>}
      </div>
      {right}
    </div>
  );
}

export function NewChatDialog({ open, onOpenChange, onOpened }) {
  const [tab, setTab] = useState("dm");
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const { data: people = [], isLoading } = usePeople(q, tab === "group" ? "group" : "dm", open);
  useEffect(() => { if (!open) { setQ(""); setName(""); setPicked([]); setTab("dm"); } }, [open]);

  const openDm = async (p) => {
    setBusy(true);
    const r = await call("chatOpenDirect", { user_id: p.id });
    setBusy(false);
    if (!r.success) { toast.error(r.error || "Couldn't start that chat."); return; }
    onOpened(r.conversation_id); onOpenChange(false);
  };
  const createGroup = async () => {
    setBusy(true);
    const r = await call("chatCreateGroup", { name, member_ids: picked.map((p) => p.id) });
    setBusy(false);
    if (!r.success) { toast.error(r.error || "Couldn't create the group."); return; }
    onOpened(r.conversation_id); onOpenChange(false);
  };
  const toggle = (p) => setPicked((l) => (l.some((x) => x.id === p.id) ? l.filter((x) => x.id !== p.id) : [...l, p]));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New message</DialogTitle></DialogHeader>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="grid grid-cols-2 w-full"><TabsTrigger value="dm">Private</TabsTrigger><TabsTrigger value="group">Group</TabsTrigger></TabsList>
        </Tabs>
        {tab === "group" && (
          <Input placeholder="Group name, e.g. 6am crew" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        )}
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {tab === "group" && picked.length > 0 && (
          <div className="flex flex-wrap gap-1">{picked.map((p) => <Badge key={p.id} variant="secondary" className="cursor-pointer" onClick={() => toggle(p)}>{p.name} ✕</Badge>)}</div>
        )}
        <div className="max-h-72 overflow-y-auto -mx-2">
          {isLoading ? <div className="py-6 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></div> :
            people.length === 0 ? <p className="text-sm text-muted-foreground text-center py-6">No one found.</p> :
              people.map((p) => tab === "dm" ? (
                <PersonRow key={p.id} p={p} onClick={busy ? undefined : () => openDm(p)} />
              ) : (
                <PersonRow key={p.id} p={p} onClick={p.can_add ? () => toggle(p) : undefined}
                  right={p.can_add ? <Checkbox checked={picked.some((x) => x.id === p.id)} /> : <span className="text-[11px] text-muted-foreground">Parent or coach adds</span>} />
              ))}
        </div>
        {tab === "group" && (
          <DialogFooter>
            <p className="text-[11px] text-muted-foreground mr-auto self-center">Admins join every group as moderators.</p>
            <Button disabled={busy || !name.trim()} onClick={createGroup}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Create group"}</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ChatInfoSheet({ open, onOpenChange, data, meId, onChanged, onLeft, video }) {
  const conv = data?.conversation;
  const [rename, setRename] = useState("");
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const { data: people = [] } = usePeople(q, "group", open && adding);
  useEffect(() => { setRename(conv?.name || ""); setAdding(false); setQ(""); }, [conv?.id, open]);  
  if (!conv) return null;
  const isGroup = conv.kind === "group";
  const mod = data.can_moderate;
  const member = !!data.me?.role;
  const run = async (name, payload, okMsg) => {
    const r = await call(name, payload);
    if (!r.success) { toast.error(r.error || "That didn't work."); return false; }
    if (okMsg) toast.success(okMsg);
    onChanged?.();
    return true;
  };
  const other = conv.members.find((m) => m.id !== meId);
  const roleBadge = (m) => m.role === "moderator" ? <Badge variant="outline" className="text-[10px]"><Shield className="w-3 h-3 mr-1" />Moderator</Badge>
    : m.role === "owner" ? <Badge variant="outline" className="text-[10px]"><Crown className="w-3 h-3 mr-1" />Owner</Badge> : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader><SheetTitle>{isGroup ? "Group details" : conv.name}</SheetTitle></SheetHeader>
        <div className="space-y-5 mt-4">
          {isGroup && mod && (
            <div className="flex gap-2">
              <Input value={rename} onChange={(e) => setRename(e.target.value)} maxLength={80} />
              <Button variant="secondary" disabled={!rename.trim() || rename === conv.name} onClick={() => run("chatUpdateGroup", { conversation_id: conv.id, name: rename }, "Renamed.")}>Rename</Button>
            </div>
          )}
          {video}
          {isGroup && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <h3 className="text-sm font-semibold">{conv.members.length} people</h3>
                {mod && <Button size="sm" variant="ghost" onClick={() => setAdding(!adding)}><UserPlus className="w-4 h-4 mr-1" />Add</Button>}
              </div>
              {adding && (
                <div className="border rounded-lg p-2 mb-2 space-y-1">
                  <Input placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
                  <div className="max-h-48 overflow-y-auto">
                    {people.filter((p) => !conv.members.some((m) => m.id === p.id)).map((p) => (
                      <PersonRow key={p.id} p={p} onClick={p.can_add ? () => run("chatUpdateGroup", { conversation_id: conv.id, add_ids: [p.id] }, `${p.name} added.`) : undefined}
                        right={p.can_add ? <UserPlus className="w-4 h-4 text-muted-foreground" /> : <span className="text-[11px] text-muted-foreground">Parent or coach adds</span>} />
                    ))}
                  </div>
                </div>
              )}
              <div className="-mx-2">
                {conv.members.map((m) => (
                  <PersonRow key={m.id} p={{ ...m, name: m.id === meId ? `${m.name} (you)` : m.name }} right={(
                    <div className="flex items-center gap-1">
                      {roleBadge(m)}
                      {mod && m.id !== meId && m.role !== "moderator" && (
                        <>
                          <Button size="icon" variant="ghost" title={m.role === "owner" ? "Make a regular member" : "Make an owner"} onClick={() => run("chatUpdateGroup", { conversation_id: conv.id, set_role: { user_id: m.id, role: m.role === "owner" ? "member" : "owner" } })}><Crown className="w-4 h-4" /></Button>
                          <Button size="icon" variant="ghost" title="Remove from group" onClick={() => run("chatUpdateGroup", { conversation_id: conv.id, remove_ids: [m.id] }, `${m.name} removed.`)}><UserMinus className="w-4 h-4" /></Button>
                        </>
                      )}
                    </div>
                  )} />
                ))}
              </div>
            </div>
          )}
          {member && (
            <div className="space-y-2">
              <Button variant="outline" className="w-full justify-start" onClick={() => run("chatMute", { conversation_id: conv.id, muted: !data.me.muted }, data.me.muted ? "Notifications on." : "Muted.")}>
                {data.me.muted ? <><Bell className="w-4 h-4 mr-2" />Turn notifications on</> : <><BellOff className="w-4 h-4 mr-2" />Mute notifications</>}
              </Button>
              {!isGroup && other && !other.staff && (
                <Button variant="outline" className="w-full justify-start" onClick={() => run("chatSettings", { block: { user_id: other.id, blocked: true } }, `${other.name} is blocked. Unblock anytime in message settings.`)}>
                  <Ban className="w-4 h-4 mr-2" />Block {other.name}
                </Button>
              )}
              <Button variant="outline" className="w-full justify-start" onClick={() => setReportOpen(true)}><Flag className="w-4 h-4 mr-2" />Report this chat</Button>
              {isGroup && data.me.role !== "moderator" && (
                <Button variant="outline" className="w-full justify-start text-red-600" onClick={async () => { if (await run("chatLeave", { conversation_id: conv.id }, "You left the group.")) onLeft?.(); }}>
                  <LogOut className="w-4 h-4 mr-2" />Leave group
                </Button>
              )}
            </div>
          )}
        </div>
        <ReportDialog open={reportOpen} onOpenChange={setReportOpen} conversationId={conv.id} />
      </SheetContent>
    </Sheet>
  );
}

export function ReportDialog({ open, onOpenChange, conversationId, messageId }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!open) setReason(""); }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Report {messageId ? "this message" : "this chat"}</DialogTitle>
          <DialogDescription>An admin will read this conversation and follow up. The other person isn&apos;t told who reported it.</DialogDescription>
        </DialogHeader>
        <Textarea placeholder="What happened? (optional)" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy} onClick={async () => {
            setBusy(true);
            const r = await call("chatReport", { conversation_id: conversationId, message_id: messageId || null, reason });
            setBusy(false);
            if (!r.success) { toast.error(r.error || "Couldn't send the report."); return; }
            toast.success("Thanks. An admin will look at it."); onOpenChange(false);
          }}>Send report</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ChatSettingsDialog({ open, onOpenChange, isStaff }) {
  const { data, refetch } = useQuery({ queryKey: ["chatSettings"], queryFn: () => call("chatSettings", {}), enabled: open });
  const set = async (payload) => { const r = await call("chatSettings", payload); if (!r.success) toast.error(r.error || "That didn't work."); refetch(); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Message settings</DialogTitle></DialogHeader>
        {!data ? <Loader2 className="w-4 h-4 animate-spin" /> : (
          <div className="space-y-4">
            {!isStaff && (
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">Messages from other members</div>
                  <div className="text-xs text-muted-foreground">Coaches and staff can always message you.</div>
                </div>
                <Switch checked={data.member_dms} onCheckedChange={(v) => set({ member_dms: v })} />
              </div>
            )}
            <div>
              <div className="text-sm font-medium mb-1">Blocked</div>
              {data.blocked?.length ? data.blocked.map((b) => (
                <div key={b.id} className="flex items-center justify-between py-1 text-sm">
                  {b.name}
                  <Button size="sm" variant="ghost" onClick={() => set({ block: { user_id: b.id, blocked: false } })}>Unblock</Button>
                </div>
              )) : <p className="text-xs text-muted-foreground">You haven&apos;t blocked anyone.</p>}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ReportsDialog({ open, onOpenChange, onOpenChat }) {
  const { data, refetch } = useQuery({ queryKey: ["chatReports"], queryFn: () => call("chatReports", {}), enabled: open });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Reported chats</DialogTitle></DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto space-y-2">
          {!data ? <Loader2 className="w-4 h-4 animate-spin" /> : data.reports?.length ? data.reports.map((r) => (
            <div key={r.id} className="border rounded-lg p-3 text-sm space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium">{r.kind === "group" ? r.name : "Private chat"}</span>
                <Badge variant={r.status === "open" ? "destructive" : "secondary"}>{r.status === "open" ? "Open" : "Handled"}</Badge>
              </div>
              <div className="text-xs text-muted-foreground">Reported by {r.reporter} · {new Date(r.created_date).toLocaleString()}</div>
              {r.reason && <p>{r.reason}</p>}
              <div className="flex gap-2 pt-1">
                <Button size="sm" variant="secondary" onClick={() => { onOpenChat(r.conversation_id); onOpenChange(false); }}>Open chat</Button>
                {r.status === "open" && <Button size="sm" variant="ghost" onClick={async () => { await call("chatResolveReport", { id: r.id }); refetch(); }}>Mark handled</Button>}
              </div>
            </div>
          )) : <p className="text-sm text-muted-foreground">No reports.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

