import { AppShell } from "@/components/AppShell";
import { GardenBoard } from "@/components/GardenBoard";
import { getHouseholdContext } from "@/lib/context";
import { createClient } from "@/lib/supabase/server";
import { todayInTimezone } from "@/lib/date";

export const dynamic = "force-dynamic";

export default async function GardenPage() {
  const ctx = await getHouseholdContext();

  // Idempotently provision garden defaults (Garden category, frost settings,
  // starter templates) so an already-onboarded household is seeded on first open.
  const supabase = await createClient();
  await supabase.rpc("ensure_garden");

  const today = todayInTimezone(ctx.household.timezone);

  return (
    <AppShell ctx={ctx} active="/garden">
      <GardenBoard
        householdId={ctx.household.id}
        members={ctx.members}
        today={today}
      />
    </AppShell>
  );
}
