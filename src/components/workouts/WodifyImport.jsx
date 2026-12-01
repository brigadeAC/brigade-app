// Admin: copy group programming from Wodify, and keep chosen programs in step.
import React, { useEffect, useRef, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { todayKey, addDays } from "@/lib/programs";

const call = async (name, payload = {}) => {
  const { data } = await base44.functions.invoke(name, payload);
  if (!data?.success) throw new Error(data?.error || "Something went wrong.");
  return data;
};

export default function WodifyImport({ open, onOpenChange, onImported }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState(new Set());
  const [from, setFrom] = useState("2020-01-01");
  const [to, setTo] = useState(addDays(todayKey(), 30));
  const [run, setRun] = useState(null); // { program, page, totals, done }
  const [syncOn, setSyncOn] = useState(false);
  const stop = useRef(false);

  useEffect(() => {
    if (!open) return;
    setError(""); setInfo(null); setRun(null);
    call("wodifyPrograms").then((d) => {
      setInfo(d);
      const saved = new Set((d.sync?.program_ids || []).map(Number));
      setPicked(saved.size ? saved : new Set(d.programs.filter((p) => p.is_active).map((p) => p.id)));
      setSyncOn(!!d.sync?.enabled);
    }).catch((e) => setError(e.message));
  }, [open]);

  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const start = async () => {
    const programs = info.programs.filter((p) => picked.has(p.id));
    if (!programs.length) { toast.error("Pick at least one program."); return; }
    stop.current = false;
    const totals = { created: 0, updated: 0, unchanged: 0, kept: 0, errors: [] };
    try {
      for (const p of programs) {
        for (let page = 1; ; page += 1) {
          if (stop.current) throw new Error("stopped");
          setRun({ program: p.name, page, totals: { ...totals } });
          const r = await call("wodifyImportPage", { program_id: p.id, page, from, to });
          for (const k of ["created", "updated", "unchanged", "kept"]) totals[k] += r[k] || 0;
          totals.errors.push(...(r.errors || []));
          if (!r.has_more) break;
        }
      }
      setRun({ done: true, totals });
      const summary = `${programs.length} programs, ${from} to ${to}: ${totals.created} new, ${totals.updated} updated, ${totals.kept} kept`;
      await call("wodifyImportDone", { summary }).catch(() => {});
      toast.success(`Imported: ${totals.created} new, ${totals.updated} updated.`);
      onImported?.();
    } catch (e) {
      setRun({ done: true, stopped: e.message === "stopped", totals, error: e.message === "stopped" ? "" : e.message });
      onImported?.();
    }
  };

  const saveSync = async (on) => {
    try {
      const d = await call("wodifySaveSync", { enabled: on, program_ids: [...picked] });
      setSyncOn(d.sync.enabled);
      toast.success(d.sync.enabled ? "Nightly copy is on for the ticked programs." : "Syncing is off.");
    } catch (e) { toast.error(e.message); }
  };

  const busy = run && !run.done;
  const t = run?.totals;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import from Wodify</DialogTitle>
          <DialogDescription>
            Copies workouts, coach notes and scoring from Wodify. Each program shows up as its own class type here. A workout a coach wrote in the app is never replaced.
          </DialogDescription>
        </DialogHeader>

        {error && <p className="text-sm text-red-600">{error}</p>}
        {!info && !error && <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin" /></div>}

        {info && (
          <div className="space-y-4">
            <div>
              <Label className="mb-1.5 block">Programs</Label>
              <div className="rounded-lg border border-border divide-y divide-border max-h-64 overflow-y-auto">
                {info.programs.map((p) => (
                  <label key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} disabled={busy} />
                    <span className={p.is_active ? "text-foreground" : "text-muted-foreground"}>{p.name}{!p.is_active && " (inactive)"}</span>
                    {p.imported && <span className="ml-auto text-xs text-muted-foreground">{p.imported.count} here</span>}
                  </label>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="wf-from">From</Label><Input id="wf-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} disabled={busy} /></div>
              <div><Label htmlFor="wf-to">To</Label><Input id="wf-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} disabled={busy} /></div>
            </div>

            {run && (
              <div className="rounded-lg bg-muted/50 p-3 text-sm space-y-1" aria-live="polite">
                {busy && <p className="flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {run.program}, page {run.page}…</p>}
                {run.done && <p className="font-medium">{run.stopped ? "Stopped." : run.error ? "Stopped with an error." : "Done."}</p>}
                {t && <p>{t.created} new · {t.updated} updated · {t.unchanged} already up to date{t.kept ? ` · ${t.kept} kept (a coach wrote that day here)` : ""}</p>}
                {run.error && <p className="text-red-600">{run.error}</p>}
                {t?.errors?.length > 0 && <p className="text-amber-700 dark:text-amber-300">{t.errors.length} workouts couldn&apos;t be copied. First: {t.errors[0]}</p>}
              </div>
            )}

            <div className="flex items-start justify-between gap-3 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium">Keep in step every night</p>
                <p className="text-xs text-muted-foreground">
                  Copies new and changed workouts for the ticked programs, from 3 days ago to 3 weeks ahead. Changes made in Wodify replace the copy here.
                  {info.last_sync?.at && ` Last run ${new Date(info.last_sync.at).toLocaleString()}.`}
                </p>
              </div>
              <Switch checked={syncOn} onCheckedChange={saveSync} disabled={busy} aria-label="Keep in step every night" />
            </div>
          </div>
        )}

        <DialogFooter>
          {busy ? (
            <Button variant="outline" onClick={() => { stop.current = true; }}>Stop</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>Close</Button>
              <Button onClick={start} disabled={!info || !picked.size}>Import</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
