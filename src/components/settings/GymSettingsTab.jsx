// Settings > Gym: business details and gym-wide app switches (admins and settings.manage).
import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import WorkoutLevels from "@/components/workouts/WorkoutLevels";

const call = async (name, payload = {}) => {
  const { data } = await base44.functions.invoke(name, payload);
  if (!data?.success) throw new Error(data?.error || "Something went wrong.");
  return data;
};

const FIELDS = [
  ["name", "Business name", "Brigade Athletic Club"], ["short_name", "Short name (app and phone screens)", "Brigade"],
  ["street", "Street address", ""], ["city", "City", ""], ["state", "State", ""], ["zip", "ZIP", ""],
  ["phone", "Phone", ""], ["email", "Email", ""], ["website", "Website", "https://"],
  ["instagram", "Instagram", "https://instagram.com/…"], ["facebook", "Facebook", "https://facebook.com/…"],
];

function Section({ title, hint, children }) {
  return (
    <div className="glass-card rounded-2xl p-6 space-y-4">
      <div>
        <h3 className="text-lg font-semibold text-foreground">{title}</h3>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }) {
  return (
    <label className="flex items-start justify-between gap-4">
      <span><span className="block text-sm font-medium text-foreground">{label}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </label>
  );
}

export default function GymSettingsTab() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["gymProfile"], queryFn: () => call("gymProfile") });
  const { data: classTypes = [] } = useQuery({ queryKey: ["classTypes"], queryFn: () => base44.entities.ClassType.list("sort") });
  const [profile, setProfile] = useState(null);
  const [prefs, setPrefs] = useState(null);
  const [busy, setBusy] = useState(null);
  const [levelsOpen, setLevelsOpen] = useState(false);

  useEffect(() => { if (data) { setProfile(data.profile); setPrefs(data.prefs); } }, [data]);
  if (isLoading || !profile || !prefs) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  const saveProfile = async () => {
    setBusy("profile");
    try { await call("saveGymProfile", profile); toast.success("Business details saved."); qc.invalidateQueries({ queryKey: ["gymProfile"] }); }
    catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };
  const savePrefs = async (patch) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    try { const d = await call("saveAppPrefs", patch); setPrefs(d.prefs); qc.invalidateQueries({ queryKey: ["gymProfile"] }); }
    catch (e) { toast.error(e.message); setPrefs(prefs); }
  };
  const saveLabels = async () => {
    setBusy("labels");
    try { await savePrefs({ rx_label: prefs.rx_label, modified_label: prefs.modified_label, workout_label: prefs.workout_label }); toast.success("Names saved."); }
    finally { setBusy(null); }
  };

  return (
    <div className="space-y-6">
      <Section title="Business details" hint="Shown to members and used in emails and on the sign-in page.">
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map(([k, label, ph]) => (
            <div key={k} className={k === "name" || k === "street" || k === "website" ? "sm:col-span-2 space-y-1.5" : "space-y-1.5"}>
              <Label htmlFor={`gym-${k}`}>{label}</Label>
              <Input id={`gym-${k}`} value={profile[k] || ""} placeholder={ph} onChange={(e) => setProfile({ ...profile, [k]: e.target.value })}
                type={k === "email" ? "email" : k === "phone" ? "tel" : "text"} />
            </div>
          ))}
        </div>
        <Button onClick={saveProfile} disabled={busy === "profile"}>{busy === "profile" && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save business details</Button>
      </Section>

      <Section title="Workouts" hint="How workouts and scores are named and shown.">
        <div className="flex items-start justify-between gap-4">
          <span><span className="block text-sm font-medium text-foreground">Workout versions</span>
            <span className="block text-xs text-muted-foreground">The versions you write (e.g. Freedom, Independence, Build, Liberty) and which programs use them.</span></span>
          <Button variant="outline" size="sm" onClick={() => setLevelsOpen(true)}>Edit versions</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5"><Label htmlFor="lbl-rx">Name for "as written"</Label><Input id="lbl-rx" value={prefs.rx_label} onChange={(e) => setPrefs({ ...prefs, rx_label: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="lbl-mod">Name for "changed it"</Label><Input id="lbl-mod" value={prefs.modified_label} onChange={(e) => setPrefs({ ...prefs, modified_label: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="lbl-wod">Name for the workout part</Label><Input id="lbl-wod" value={prefs.workout_label} placeholder="Workout, Metcon or WOD" onChange={(e) => setPrefs({ ...prefs, workout_label: e.target.value })} /></div>
        </div>
        <Button variant="outline" onClick={saveLabels} disabled={busy === "labels"}>Save names</Button>
        <Toggle label="Members can see leaderboards" hint="Off: leaderboards show only to staff and on the gym TV." checked={!!prefs.leaderboard_members} onChange={(v) => savePrefs({ leaderboard_members: v })} />
        <p className="text-xs text-muted-foreground">Publish time for workouts is on <Link className="underline" to="/DailyWorkouts">Daily Workouts</Link>.</p>
      </Section>

      <Section title="Members and messages">
        <Toggle label="Members can message each other privately" hint="Members can always message coaches. Each member can also turn this off for themselves." checked={!!prefs.member_dms} onChange={(v) => savePrefs({ member_dms: v })} />
        <Toggle label="Members can start group chats" hint="Off: only coaches start groups. Admins are always moderators." checked={!!prefs.member_groups} onChange={(v) => savePrefs({ member_groups: v })} />
      </Section>

      <WorkoutLevels open={levelsOpen} onOpenChange={setLevelsOpen} classTypes={classTypes} onSaved={() => qc.invalidateQueries({ queryKey: ["workoutLibrary"] })} />
    </div>
  );
}
