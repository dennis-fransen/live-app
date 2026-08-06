"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  GROW_STAGES,
  fetchGardenSettings,
  fetchGrowTemplates,
  fetchGrows,
  stageEmoji,
  stageLabel,
} from "@/lib/garden";
import { GrowCard } from "@/components/GrowCard";
import type {
  GardenSettings,
  GrowStage,
  GrowTemplate,
  GrowWithDetails,
  Member,
} from "@/lib/types";

type Supabase = ReturnType<typeof createClient>;

const field = "card px-3 py-2 outline-none focus:border-[var(--accent)]";

export function GardenBoard({
  householdId,
  members,
  today,
}: {
  householdId: string;
  members: Member[];
  today: string;
}) {
  const supabaseRef = useRef<Supabase>(createClient());
  const [grows, setGrows] = useState<GrowWithDetails[]>([]);
  const [templates, setTemplates] = useState<GrowTemplate[]>([]);
  const [settings, setSettings] = useState<GardenSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);

  // Suppress realtime echoes briefly after our own writes.
  const suppressUntil = useRef(0);
  const suppress = useCallback((ms = 1500) => {
    suppressUntil.current = Date.now() + ms;
  }, []);

  const reload = useCallback(async () => {
    const supabase = supabaseRef.current;
    const [g, t, s] = await Promise.all([
      fetchGrows(supabase, householdId),
      fetchGrowTemplates(supabase, householdId),
      fetchGardenSettings(supabase, householdId),
    ]);
    setGrows(g);
    setTemplates(t);
    setSettings(s);
    setLoading(false);
  }, [householdId]);

  useEffect(() => {
    reload();
    const supabase = supabaseRef.current;
    const onChange = () => Date.now() > suppressUntil.current && reload();
    const channel = supabase
      .channel(`garden:${householdId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "grows", filter: `household_id=eq.${householdId}` },
        onChange,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "grow_journal", filter: `household_id=eq.${householdId}` },
        onChange,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "task_occurrences", filter: `household_id=eq.${householdId}` },
        onChange,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "garden_settings", filter: `household_id=eq.${householdId}` },
        onChange,
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [householdId, reload]);

  const active = grows.filter((g) => !g.is_archived);
  const archived = grows.filter((g) => g.is_archived);
  const onChanged = useCallback(() => {
    suppress();
    reload();
  }, [reload, suppress]);

  if (loading) {
    return <p className="py-12 text-center text-[var(--muted)]">Loading…</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <NewGrowForm
        householdId={householdId}
        templates={templates}
        supabase={supabaseRef.current}
        defaultYear={Number(today.slice(0, 4))}
        onCreated={onChanged}
      />

      <FrostSettings
        householdId={householdId}
        settings={settings}
        supabase={supabaseRef.current}
        onChanged={onChanged}
      />

      {active.length === 0 ? (
        <p className="py-10 text-center text-[var(--muted)]">
          No grows yet — start one from a crop template above. 🌱
        </p>
      ) : (
        // Group by stage, in lifecycle order.
        GROW_STAGES.filter((s) => s !== "done").map((stage) => {
          const inStage = active.filter((g) => g.stage === stage);
          if (inStage.length === 0) return null;
          return (
            <StageSection key={stage} stage={stage} count={inStage.length}>
              {inStage.map((g) => (
                <GrowCard
                  key={g.id}
                  grow={g}
                  members={members}
                  today={today}
                  supabase={supabaseRef.current}
                  onChanged={onChanged}
                />
              ))}
            </StageSection>
          );
        })
      )}

      {/* Finished-this-season grows still worth reviewing before archiving. */}
      {active.some((g) => g.stage === "done") && (
        <StageSection
          stage="done"
          count={active.filter((g) => g.stage === "done").length}
        >
          {active
            .filter((g) => g.stage === "done")
            .map((g) => (
              <GrowCard
                key={g.id}
                grow={g}
                members={members}
                today={today}
                supabase={supabaseRef.current}
                onChanged={onChanged}
              />
            ))}
        </StageSection>
      )}

      {archived.length > 0 && (
        <div className="mt-2">
          <button
            onClick={() => setShowArchived((s) => !s)}
            className="text-sm text-[var(--muted)] hover:text-[var(--text)]"
          >
            {showArchived ? "▾" : "▸"} Archived ({archived.length})
          </button>
          {showArchived && (
            <div className="mt-2 flex flex-col gap-2">
              {archived.map((g) => (
                <GrowCard
                  key={g.id}
                  grow={g}
                  members={members}
                  today={today}
                  supabase={supabaseRef.current}
                  onChanged={onChanged}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StageSection({
  stage,
  count,
  children,
}: {
  stage: GrowStage;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-1 text-sm font-semibold text-[var(--muted)]">
        {stageEmoji(stage)} {stageLabel(stage)}{" "}
        <span className="font-normal">({count})</span>
      </h2>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}

// Create a grow from a crop template (auto-dates the whole schedule), or a
// blank one for a crop we don't have a template for.
function NewGrowForm({
  householdId,
  templates,
  supabase,
  defaultYear,
  onCreated,
}: {
  householdId: string;
  templates: GrowTemplate[];
  supabase: Supabase;
  defaultYear: number;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [templateId, setTemplateId] = useState<string>("");
  const [variety, setVariety] = useState("");
  const [location, setLocation] = useState("");
  const [year, setYear] = useState(String(defaultYear));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const blank = templateId === "__blank__";
  const [blankCrop, setBlankCrop] = useState("");

  // Succession sowing: several staggered batches of the same template.
  const [succession, setSuccession] = useState(false);
  const [intervalWeeks, setIntervalWeeks] = useState("3");
  const [batches, setBatches] = useState("4");
  const canSuccession = !!templateId && !blank;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const seasonYear = Math.max(2000, Math.floor(Number(year) || defaultYear));

    if (blank) {
      if (!blankCrop.trim()) {
        setBusy(false);
        setError("Give the crop a name.");
        return;
      }
      const { error } = await supabase.from("grows").insert({
        household_id: householdId,
        crop: blankCrop.trim(),
        variety: variety.trim() || null,
        location: location.trim() || null,
        season_year: seasonYear,
        stage: "planned",
      });
      setBusy(false);
      if (error) {
        setError(error.message);
        return;
      }
    } else {
      if (!templateId) {
        setBusy(false);
        setError("Pick a crop template (or a blank grow).");
        return;
      }
      if (succession) {
        const intervalDays = Math.round(
          Math.max(1, Number(intervalWeeks) || 3) * 7,
        );
        const nBatches = Math.max(1, Math.floor(Number(batches) || 1));
        const { data, error } = await supabase.rpc("create_succession_grows", {
          p_template: templateId,
          p_season_year: seasonYear,
          p_variety: variety.trim() || null,
          p_location: location.trim() || null,
          p_interval_days: intervalDays,
          p_batches: nBatches,
        });
        setBusy(false);
        if (error) {
          setError(error.message);
          return;
        }
        const made = Number(data ?? 0);
        setNotice(
          made < nBatches
            ? `Created ${made} batch${made === 1 ? "" : "es"} — the rest would sow after the fall frost, so they were skipped.`
            : `Created ${made} succession batch${made === 1 ? "" : "es"}.`,
        );
      } else {
        const { error } = await supabase.rpc("create_grow_from_template", {
          p_template: templateId,
          p_season_year: seasonYear,
          p_variety: variety.trim() || null,
          p_location: location.trim() || null,
        });
        setBusy(false);
        if (error) {
          setError(error.message);
          return;
        }
        setNotice(null);
      }
    }

    setTemplateId("");
    setBlankCrop("");
    setVariety("");
    setLocation("");
    setSuccession(false);
    setOpen(false);
    onCreated();
  }

  if (!open) {
    return (
      <div className="flex flex-col gap-2">
        <button
          onClick={() => {
            setNotice(null);
            setOpen(true);
          }}
          className="self-start rounded-2xl bg-[var(--accent)] px-4 py-3 font-medium text-white"
        >
          ＋ New grow
        </button>
        {notice && <p className="px-1 text-sm text-[var(--muted)]">{notice}</p>}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="card flex flex-col gap-3 p-4">
      <h2 className="font-semibold">New grow</h2>
      <label className="flex flex-col gap-1 text-sm">
        Crop template
        <select
          className={field}
          value={templateId}
          onChange={(e) => setTemplateId(e.target.value)}
          autoFocus
        >
          <option value="">Choose a crop…</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
          <option value="__blank__">Blank grow (no template)</option>
        </select>
      </label>

      {blank && (
        <label className="flex flex-col gap-1 text-sm">
          Crop name
          <input
            className={field}
            placeholder="e.g. Kale"
            value={blankCrop}
            onChange={(e) => setBlankCrop(e.target.value)}
          />
        </label>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Variety (optional)
          <input
            className={field}
            placeholder="Sungold"
            value={variety}
            onChange={(e) => setVariety(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Season year
          <input
            className={field}
            type="number"
            min={2000}
            step="1"
            value={year}
            onChange={(e) => setYear(e.target.value)}
          />
        </label>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        Location (optional — defaults from the template)
        <input
          className={field}
          placeholder="Greenhouse / bed 2"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
        />
      </label>

      {canSuccession && (
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--border)] p-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={succession}
              onChange={(e) => setSuccession(e.target.checked)}
              className="h-5 w-5 accent-[var(--accent)]"
            />
            <span className="font-medium">
              Succession sow — stagger several batches
            </span>
          </label>
          {succession && (
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
                Every … weeks
                <input
                  className={field}
                  type="number"
                  min={1}
                  step="1"
                  value={intervalWeeks}
                  onChange={(e) => setIntervalWeeks(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
                Number of batches
                <input
                  className={field}
                  type="number"
                  min={1}
                  step="1"
                  value={batches}
                  onChange={(e) => setBatches(e.target.value)}
                />
              </label>
            </div>
          )}
        </div>
      )}

      {!blank && templateId && (
        <p className="text-xs text-[var(--muted)]">
          {succession
            ? "Each batch spawns its own full schedule, shifted later by the interval. Batches that would sow after the fall frost are skipped automatically."
            : "Creating this grow spawns its full sow → plant-out → harvest schedule as garden tasks, dated from your frost settings."}
        </p>
      )}
      {error && <p className="text-sm text-[var(--overdue)]">{error}</p>}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="rounded-2xl bg-[var(--accent)] px-4 py-3 font-medium text-white disabled:opacity-50"
        >
          {busy
            ? "Creating…"
            : canSuccession && succession
              ? "Create batches"
              : "Create grow"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-2xl px-4 py-3 font-medium text-[var(--muted)]"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

// Household frost dates — every computed schedule keys off these.
function FrostSettings({
  householdId,
  settings,
  supabase,
  onChanged,
}: {
  householdId: string;
  settings: GardenSettings | null;
  supabase: Supabase;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [lastFrost, setLastFrost] = useState(settings?.last_frost_date ?? "");
  const [fallFrost, setFallFrost] = useState(
    settings?.first_fall_frost_date ?? "",
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLastFrost(settings?.last_frost_date ?? "");
    setFallFrost(settings?.first_fall_frost_date ?? "");
  }, [settings]);

  async function save() {
    if (!lastFrost || !fallFrost) return;
    setBusy(true);
    await supabase.from("garden_settings").upsert({
      household_id: householdId,
      last_frost_date: lastFrost,
      first_fall_frost_date: fallFrost,
      updated_at: new Date().toISOString(),
    });
    setBusy(false);
    setOpen(false);
    onChanged();
  }

  const fmt = (d: string | undefined) =>
    d
      ? new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        })
      : "—";

  return (
    <div className="card p-3 text-sm">
      <button
        onClick={() => setOpen((s) => !s)}
        className="flex w-full items-center justify-between text-left"
      >
        <span className="font-medium">❄️ Frost dates</span>
        <span className="text-[var(--muted)]">
          last {fmt(settings?.last_frost_date)} · first fall{" "}
          {fmt(settings?.first_fall_frost_date)} {open ? "▾" : "▸"}
        </span>
      </button>
      {open && (
        <div className="mt-3 flex flex-col gap-3 border-t border-[var(--border)] pt-3">
          <p className="text-xs text-[var(--muted)]">
            These anchor every grow&apos;s computed schedule. Last frost is set
            early (greenhouse can bridge an incidental night frost); adjust to
            taste. Changing them re-dates only grows you create afterwards.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
              Last spring frost
              <input
                className={field}
                type="date"
                value={lastFrost}
                onChange={(e) => setLastFrost(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
              First fall frost
              <input
                className={field}
                type="date"
                value={fallFrost}
                onChange={(e) => setFallFrost(e.target.value)}
              />
            </label>
          </div>
          <div className="flex gap-2">
            <button
              onClick={save}
              disabled={busy}
              className="rounded-xl bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save"}
            </button>
            <button
              onClick={() => setOpen(false)}
              className="rounded-xl px-3 py-2 text-sm text-[var(--muted)]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
