import type { SupabaseClient } from "@supabase/supabase-js";
import { daysBetween } from "@/lib/date";
import type {
  GardenSettings,
  Grow,
  GrowJournalEntry,
  GrowStage,
  GrowTaskDefinition,
  GrowTemplate,
  GrowWithDetails,
} from "@/lib/types";

// The lifecycle, in order — drives the board's grouping and the stage picker.
export const GROW_STAGES: GrowStage[] = [
  "planned",
  "preparing",
  "sowing",
  "growing",
  "harvesting",
  "done",
];

const STAGE_LABEL: Record<GrowStage, string> = {
  planned: "Planned",
  preparing: "Preparing",
  sowing: "Sowing",
  growing: "Growing",
  harvesting: "Harvesting",
  done: "Done",
};

const STAGE_EMOJI: Record<GrowStage, string> = {
  planned: "🗓️",
  preparing: "🧺",
  sowing: "🌱",
  growing: "🌿",
  harvesting: "🧑‍🌾",
  done: "✅",
};

export function stageLabel(stage: GrowStage): string {
  return STAGE_LABEL[stage];
}

export function stageEmoji(stage: GrowStage): string {
  return STAGE_EMOJI[stage];
}

// How many days until germination showed — the "how fast did it come up?" number.
export function daysToGerminate(grow: Grow): number | null {
  if (!grow.sown_on || !grow.germinated_on) return null;
  return daysBetween(grow.sown_on, grow.germinated_on);
}

// A short, glanceable harvest-window status for a grow card.
export function harvestStatus(
  grow: Grow,
  today: string,
): { label: string; soon: boolean } | null {
  const { expected_harvest_start: start, expected_harvest_end: end } = grow;
  if (!start) return null;
  if (today < start) {
    const days = daysBetween(today, start);
    return { label: `harvest in ~${days}d`, soon: days <= 14 };
  }
  if (!end || today <= end) {
    return { label: "ready to harvest", soon: true };
  }
  return { label: "harvest over", soon: false };
}

// Completed vs total occurrences across a grow's spawned tasks.
export function taskProgress(tasks: GrowTaskDefinition[]): {
  done: number;
  total: number;
} {
  let done = 0;
  let total = 0;
  for (const t of tasks) {
    for (const o of t.occurrences) {
      total += 1;
      if (o.status === "done") done += 1;
    }
  }
  return { done, total };
}

// Total logged yield, grouped by unit (kg, pcs…), for the journal summary.
export function yieldByUnit(journal: GrowJournalEntry[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const e of journal) {
    if (e.yield_amount == null) continue;
    const unit = (e.yield_unit || "").trim() || "units";
    totals[unit] = (totals[unit] ?? 0) + Number(e.yield_amount);
  }
  return totals;
}

export async function fetchGardenSettings(
  supabase: SupabaseClient,
  householdId: string,
): Promise<GardenSettings | null> {
  const { data, error } = await supabase
    .from("garden_settings")
    .select("household_id,last_frost_date,first_fall_frost_date,updated_at")
    .eq("household_id", householdId)
    .maybeSingle();
  if (error) throw error;
  return (data as unknown as GardenSettings) ?? null;
}

export async function fetchGrowTemplates(
  supabase: SupabaseClient,
  householdId: string,
): Promise<GrowTemplate[]> {
  const { data, error } = await supabase
    .from("grow_templates")
    .select(
      "id,household_id,crop,name,direct_sow,sow_offset_days,plant_out_offset_days," +
        "days_to_maturity,harvest_window_days,default_location,notes,sort_order",
    )
    .eq("household_id", householdId)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as GrowTemplate[];
}

// All grows for a household, each with its journal and a rollup of its spawned
// task definitions + occurrence statuses (for the progress bar).
export async function fetchGrows(
  supabase: SupabaseClient,
  householdId: string,
): Promise<GrowWithDetails[]> {
  const { data, error } = await supabase
    .from("grows")
    .select(
      "id,household_id,crop,variety,location,season_year,template_id,stage," +
        "last_frost_date,sow_date,plant_out_date,expected_harvest_start,expected_harvest_end," +
        "days_to_maturity,sown_on,germinated_on,first_harvest_on,notes,project_id," +
        "is_archived,sort_order,created_at," +
        "journal:grow_journal(id,household_id,grow_id,entry_date,entry_type,body,yield_amount,yield_unit,created_by,created_at)," +
        "tasks:task_definitions(id,title,grow_stage,is_active,occurrences:task_occurrences(id,due_date,status))",
    )
    .eq("household_id", householdId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true })
    .order("entry_date", { ascending: false, foreignTable: "grow_journal" });
  if (error) throw error;

  const rows = (data ?? []) as unknown as (Grow & {
    journal: GrowJournalEntry[];
    tasks: (GrowTaskDefinition & { occurrences: GrowTaskDefinition["occurrences"] })[];
  })[];

  return rows.map((r) => ({
    ...r,
    journal: (r.journal ?? []).map((j) => ({
      ...j,
      yield_amount: j.yield_amount == null ? null : Number(j.yield_amount),
    })),
    tasks: r.tasks ?? [],
  }));
}
