import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { Label } from "@/components/ui/label";

export default function ClientCoachSelect({ open, editing, value, onChange }) {
  const id = useId();
  const { data: coaches = [], isPending, isError } = useQuery({
    queryKey: ["client-assignment-coaches"],
    enabled: open,
    queryFn: async () => {
      const { data } = await base44.functions.invoke("classCoaches", {});
      if (!data?.success) throw new Error(data?.error || "Could not load coaches.");
      return data.coaches;
    },
  });

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Assigned coach</Label>
      <select
        id={id}
        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
        value={value}
        disabled={isPending || isError}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{editing ? "Unassigned" : "Me (default)"}</option>
        {value && !coaches.some((coach) => coach.id === value) && (
          <option value={value}>Current coach</option>
        )}
        {coaches.map((coach) => (
          <option key={coach.id} value={coach.id}>{coach.full_name}</option>
        ))}
      </select>
      {isError && <p role="alert" className="text-sm text-muted-foreground">Could not load the coach list.</p>}
    </div>
  );
}
