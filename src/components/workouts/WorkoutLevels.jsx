// Coach settings: the gym's workout versions (e.g. Freedom, Independence, Liberty)
// and which programs use them. Any version can be done Rx (as written) or Modified.
import React, { useEffect, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

const call = async (name, payload = {}) => {
  const { data } = await base44.functions.invoke(name, payload);
  if (!data?.success) throw new Error(data?.error || "Something went wrong.");
  return data;
};

export default function WorkoutLevels({ open, onOpenChange, classTypes = [], onSaved }) {
  const [levels, setLevels] = useState(null);
  const [map, setMap] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLevels(null);
    call("workoutLevels").then((d) => {
      setLevels(d.levels.map((l) => ({ ...l })));
      // First time: every program uses every version.
      const all = d.levels.map((l) => l.id);
      const m = { ...d.class_types };
      if (!d.saved) { m._general = all; classTypes.forEach((t) => { m[t.id] = all; }); }
      setMap(m);
    }).catch((e) => toast.error(e.message));
  }, [open]);

  const setLevel = (i, k, v) => setLevels((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const move = (i, d) => setLevels((ls) => { const n = [...ls]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const remove = (i) => setLevels((ls) => ls.filter((_, j) => j !== i));
  const add = () => setLevels((ls) => [...ls, { id: "", name: "", note: "", aliases: [] }]);
  const toggle = (ct, id) => setMap((m) => {
    const cur = new Set(m[ct] || []);
    if (cur.has(id)) cur.delete(id); else cur.add(id);
    return { ...m, [ct]: [...cur] };
  });

  const save = async () => {
    if (levels.some((l) => !l.name.trim())) { toast.error("Give every version a name, or remove it."); return; }
    setBusy(true);
    try {
      // New versions have no id yet: the server makes one from the name, so tick them by name afterwards.
      const d = await call("saveWorkoutLevels", { levels, class_types: map });
      const unnamed = levels.filter((l) => !l.id).map((l) => l.name.trim().toLowerCase());
      if (unnamed.length) {
        const fresh = d.levels.filter((l) => unnamed.includes(l.name.toLowerCase())).map((l) => l.id);
        const m2 = Object.fromEntries(Object.entries({ _general: [], ...Object.fromEntries(classTypes.map((t) => [t.id, []])), ...d.class_types }).map(([k, v]) => [k, [...new Set([...v, ...fresh])]]));
        await call("saveWorkoutLevels", { levels: d.levels, class_types: m2 });
      }
      toast.success("Versions saved.");
      onSaved?.();
      onOpenChange(false);
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  const programs = [{ id: "_general", name: "All classes (general workout)" }, ...classTypes.filter((t) => t.is_active !== false)];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Workout versions</DialogTitle>
          <DialogDescription>
            Name the versions you write for each workout, hardest first. Members pick one when they log a score, then say whether they did it Rx (as written) or Modified.
          </DialogDescription>
        </DialogHeader>
        {!levels ? <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
          <div className="space-y-5">
            <div className="space-y-2">
              {levels.map((l, i) => (
                <div key={i} className="space-y-1.5 rounded-lg border border-border p-2">
                <div className="flex items-center gap-2">
                  <Input value={l.name} onChange={(e) => setLevel(i, "name", e.target.value)} placeholder="Name, e.g. Freedom" aria-label="Version name" className="flex-1" />
                  <Input value={l.note} onChange={(e) => setLevel(i, "note", e.target.value)} placeholder="Note, e.g. Advanced" aria-label="Version note" className="w-36" />
                  <Button type="button" size="icon" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="w-4 h-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" disabled={i === levels.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="w-4 h-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" onClick={() => remove(i)} aria-label="Remove version"><Trash2 className="w-4 h-4" /></Button>
                </div>
                <Input value={Array.isArray(l.aliases) ? l.aliases.join(", ") : l.aliases || ""} onChange={(e) => setLevel(i, "aliases", e.target.value)}
                  placeholder="Also written as (for the Wodify import), e.g. Perform (RX+), RX+" aria-label="Also written as" className="text-sm" />
                </div>
              ))}
              {levels.length < 8 && <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={add}><Plus className="w-4 h-4" /> Add a version</Button>}
            </div>

            {levels.some((l) => l.id) && (
              <div>
                <Label className="mb-1.5 block">Which programs use them</Label>
                <div className="rounded-lg border border-border divide-y divide-border max-h-72 overflow-y-auto">
                  {programs.map((p) => (
                    <div key={p.id} className="px-3 py-2">
                      <p className="text-sm font-medium text-foreground">{p.name}</p>
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                        {levels.filter((l) => l.id).map((l) => (
                          <label key={l.id} className="flex items-center gap-1.5 text-sm text-muted-foreground">
                            <input type="checkbox" checked={(map[p.id] || []).includes(l.id)} onChange={() => toggle(p.id, l.id)} /> {l.name}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">A program with nothing ticked only asks Rx or Modified.</p>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={!levels || busy}>{busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
