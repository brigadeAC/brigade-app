import React, { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { asksRx, formatClock, parseClock, pickLevel, saveLevel, usesVersions } from "@/lib/scores";
import { Switch } from "@/components/ui/switch";

const Pill = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={active}
    className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
      active ? "border-primary bg-primary/15 text-foreground" : "border-border bg-secondary/40 text-muted-foreground hover:border-primary/30"
    }`}
  >
    {children}
  </button>
);

const Field = ({ label, children }) => (
  <label className="block flex-1 min-w-0">
    <span className="text-xs text-muted-foreground">{label}</span>
    <div className="mt-1">{children}</div>
  </label>
);

// Starting values for the form, from an existing score if there is one.
function initial(scoring, score, levels, levelHint) {
  const v = score?.value || {};
  return {
    clock: v.seconds && !v.capped ? formatClock(v.seconds) : "",
    capped: !!v.capped,
    rounds: v.rounds ?? "",
    reps: v.reps ?? (scoring?.type === "load" && scoring?.reps ? String(scoring.reps) : ""),
    sets: v.sets ?? (scoring?.sets ? String(scoring.sets) : ""),
    load: v.load ?? "",
    setRows: Array.isArray(v.sets_detail) && v.sets_detail.length
      ? v.sets_detail.map((x) => ({ reps: String(x.reps), load: String(x.load) }))
      : Array.from({ length: Math.min(scoring?.sets || 3, 30) }, () => ({ reps: scoring?.reps ? String(scoring.reps) : "", load: "" })),
    unit: v.unit || scoring?.unit || (scoring?.type === "load" ? "lb" : scoring?.type === "distance" ? "m" : ""),
    distance: v.distance ?? "",
    roundVals: Array.isArray(v.rounds)
      ? v.rounds.map((x) => (scoring?.round_metric === "time" || !scoring?.round_metric ? formatClock(x) : String(x)))
      : Array.from({ length: Math.min(scoring?.rounds || 5, 50) }, () => ""),
    calories: v.calories ?? "",
    level_id: score?.level_id || pickLevel(levels, levelHint),
    rx: score?.rx === true ? true : score?.rx === false ? false : score?.division ? score.division !== "scaled" : false,
    comment: score?.comment || "",
  };
}

// The "Log score" form. It fits the section's scoring type; the server checks the numbers.
export default function ScoreForm({ section, score, busy, onSave, onCancel, levels: allLevels = [], levelHint = null, labels = {} }) {
  const levels = usesVersions(section) ? allLevels : [];
  const scoring = section.scoring || {};
  const [f, setF] = useState(() => initial(scoring, score, levels, levelHint));
  const wantsRx = asksRx(section);
  const [problem, setProblem] = useState("");
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e?.target ? e.target.value : e }));

  const buildValue = () => {
    switch (scoring.type) {
      case "time":
        if (f.capped) return { capped: true, reps: f.reps === "" ? null : Number(f.reps) };
        {
          const seconds = parseClock(f.clock);
          if (seconds === null) return { error: "Enter your time like 12:34." };
          return { seconds };
        }
      case "rounds_reps": return { rounds: f.rounds === "" ? 0 : Number(f.rounds), reps: f.reps === "" ? 0 : Number(f.reps) };
      case "load":
        if (scoring.per_set) {
          const rows = f.setRows.filter((r) => r.load !== "");
          if (!rows.length) return { error: "Enter the weight for at least one set." };
          return { unit: f.unit, sets_detail: rows.map((r) => ({ reps: r.reps === "" ? null : Number(r.reps), load: Number(r.load) })) };
        }
        return { load: f.load === "" ? null : Number(f.load), unit: f.unit, ...(f.reps !== "" ? { reps: Number(f.reps) } : {}), ...(f.sets !== "" ? { sets: Number(f.sets) } : {}) };
      case "reps": return { reps: f.reps === "" ? null : Number(f.reps) };
      case "distance": return { distance: f.distance === "" ? null : Number(f.distance), unit: f.unit };
      case "calories": return { calories: f.calories === "" ? null : Number(f.calories) };
      case "each_round": {
        const isTime = (scoring.round_metric || "time") === "time";
        const vals = [];
        for (const x of f.roundVals) {
          if (x === "") continue;
          const n = isTime ? parseClock(x) : Number(x);
          if (n === null || !Number.isFinite(n)) return { error: isTime ? "Enter each round like 1:05." : "Enter a number for each round." };
          vals.push(n);
        }
        if (!vals.length) return { error: "Enter at least one round." };
        return { rounds: vals, ...(scoring.unit ? { unit: f.unit || scoring.unit } : {}) };
      }
      case "check": return { done: true };
      default: return { error: "This part is not scored." };
    }
  };

  const submit = (e) => {
    e.preventDefault();
    const value = buildValue();
    if (value.error) { setProblem(value.error); return; }
    if (levels.length && !f.level_id) { setProblem("Pick which version you did."); return; }
    setProblem("");
    if (f.level_id) saveLevel(f.level_id);
    onSave({ ...(levels.length ? { level_id: f.level_id } : {}), ...(wantsRx ? { rx: f.rx } : {}), value, comment: f.comment });
  };

  const num = (k, placeholder, step = "1") => (
    <Input type="number" inputMode={step === "1" ? "numeric" : "decimal"} min="0" step={step} value={f[k]} onChange={set(k)} placeholder={placeholder} />
  );

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-border bg-secondary/20 p-3">
      {scoring.type === "time" && (
        <>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={f.capped} onChange={(e) => setF((p) => ({ ...p, capped: e.target.checked }))} />
            Hit the cap{scoring.time_cap_sec ? ` (${formatClock(scoring.time_cap_sec)})` : ""}
          </label>
          {f.capped
            ? <Field label="Reps done at the cap">{num("reps", "e.g. 87")}</Field>
            : <Field label="Time (mm:ss)"><Input inputMode="numeric" value={f.clock} onChange={set("clock")} placeholder="12:34" autoComplete="off" /></Field>}
        </>
      )}
      {scoring.type === "rounds_reps" && (
        <div className="flex gap-3">
          <Field label="Rounds">{num("rounds", "0")}</Field>
          <Field label={scoring.reps_per_round ? `Extra reps (of ${scoring.reps_per_round})` : "Extra reps"}>{num("reps", "0")}</Field>
        </div>
      )}
      {scoring.type === "load" && (scoring.sets || scoring.reps) && (
        <p className="text-xs text-muted-foreground">
          Prescribed: {scoring.sets ? `${scoring.sets} set${scoring.sets === 1 ? "" : "s"}` : ""}{scoring.sets && scoring.reps ? " × " : ""}{scoring.reps ? `${scoring.reps} rep${scoring.reps === 1 ? "" : "s"}` : ""}
        </p>
      )}
      {scoring.type === "load" && scoring.per_set && (
        <div className="space-y-2">
          {f.setRows.map((r, i) => (
            <div key={i} className="flex items-end gap-2">
              <span className="w-12 pb-2 text-xs text-muted-foreground">Set {i + 1}</span>
              <Field label="Reps"><Input type="number" inputMode="numeric" min="1" step="1" value={r.reps} onChange={(e) => setF((p) => ({ ...p, setRows: p.setRows.map((x, j) => (j === i ? { ...x, reps: e.target.value } : x)) }))} /></Field>
              <Field label={`Weight (${f.unit})`}><Input type="number" inputMode="decimal" min="0" step="0.5" value={r.load} onChange={(e) => setF((p) => ({ ...p, setRows: p.setRows.map((x, j) => (j === i ? { ...x, load: e.target.value } : x)) }))} /></Field>
              <Button type="button" variant="ghost" size="sm" disabled={f.setRows.length <= 1} onClick={() => setF((p) => ({ ...p, setRows: p.setRows.filter((_, j) => j !== i) }))} aria-label={`Remove set ${i + 1}`}>✕</Button>
            </div>
          ))}
          <div className="flex items-center gap-3">
            <Button type="button" variant="outline" size="sm" disabled={f.setRows.length >= 30}
              onClick={() => setF((p) => ({ ...p, setRows: [...p.setRows, { reps: p.setRows[p.setRows.length - 1]?.reps || "", load: p.setRows[p.setRows.length - 1]?.load || "" }] }))}>Add a set</Button>
            <div className="flex gap-1.5">{["lb", "kg"].map((u) => <Pill key={u} active={f.unit === u} onClick={() => set("unit")(u)}>{u}</Pill>)}</div>
          </div>
        </div>
      )}
      {scoring.type === "load" && !scoring.per_set && (
        <div className="flex gap-3">
          <Field label="Sets">{num("sets", scoring.sets ? String(scoring.sets) : "1")}</Field>
          <Field label="Reps per set">{num("reps", scoring.reps ? String(scoring.reps) : "e.g. 5")}</Field>
        </div>
      )}
      {scoring.type === "load" && !scoring.per_set && (
        <div className="flex items-end gap-3">
          <Field label="Weight">{num("load", "e.g. 185", "0.5")}</Field>
          <div className="flex gap-1.5 pb-0.5">
            {["lb", "kg"].map((u) => <Pill key={u} active={f.unit === u} onClick={() => set("unit")(u)}>{u}</Pill>)}
          </div>
        </div>
      )}
      {scoring.type === "reps" && <Field label="Reps">{num("reps", "e.g. 50")}</Field>}
      {scoring.type === "each_round" && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Your {({ time: "time", reps: "reps", load: `weight (${f.unit || scoring.unit || "lb"})`, calories: "calories", distance: `distance (${f.unit || scoring.unit || "m"})` })[scoring.round_metric || "time"]} for each round{scoring.rounds ? ` (${scoring.rounds} rounds)` : ""}.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {f.roundVals.map((x, i) => (
              <Field key={i} label={`Round ${i + 1}`}>
                <Input inputMode={(scoring.round_metric || "time") === "time" ? "numeric" : "decimal"} value={x} placeholder={(scoring.round_metric || "time") === "time" ? "1:05" : ""}
                  onChange={(e) => setF((p) => ({ ...p, roundVals: p.roundVals.map((y, j) => (j === i ? e.target.value : y)) }))} />
              </Field>
            ))}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" disabled={f.roundVals.length >= 50} onClick={() => setF((p) => ({ ...p, roundVals: [...p.roundVals, ""] }))}>Add a round</Button>
            <Button type="button" variant="ghost" size="sm" disabled={f.roundVals.length <= 1} onClick={() => setF((p) => ({ ...p, roundVals: p.roundVals.slice(0, -1) }))}>Remove last</Button>
          </div>
        </div>
      )}
      {scoring.type === "distance" && <Field label={`Distance (${f.unit || "m"})`}>{num("distance", "e.g. 2000", "0.01")}</Field>}
      {scoring.type === "calories" && <Field label="Calories">{num("calories", "e.g. 40")}</Field>}
      {scoring.type === "check" && <p className="text-sm text-muted-foreground">Mark this part as done.</p>}

      {levels.length > 0 && (
        <div>
          <span className="text-xs text-muted-foreground">Version</span>
          <div className="mt-1 flex flex-wrap gap-2">
            {levels.map((l) => <Pill key={l.id} active={f.level_id === l.id} onClick={() => set("level_id")(l.id)}>{l.name}</Pill>)}
          </div>
        </div>
      )}
      {wantsRx && (
        <label className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-3 py-2">
          <span>
            <span className="block text-sm font-medium text-foreground">{labels.rx || "Rx"}</span>
            <span className="block text-xs text-muted-foreground">{f.rx ? "Done exactly as written" : `Off: ${(labels.modified || "Modified").toLowerCase()} (changed a weight, movement or reps)`}</span>
          </span>
          <Switch checked={!!f.rx} onCheckedChange={(v) => set("rx")(!!v)} aria-label="Rx: done exactly as written" />
        </label>
      )}
      <Field label="Comment (optional)">
        <Textarea rows={2} maxLength={280} value={f.comment} onChange={set("comment")} placeholder="Weights used, how it felt…" />
      </Field>
      {problem && <p className="text-sm text-red-500">{problem}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy} className="flex-1">
          {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{scoring.type === "check" ? "Mark done" : score ? "Save changes" : "Save score"}
        </Button>
        {onCancel && <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>}
      </div>
    </form>
  );
}
