"use client";

import { useState } from "react";
import { useActiveMember } from "@/components/ActiveMember";
import { createClient } from "@/lib/supabase/client";
import {
  GROW_STAGES,
  daysToGerminate,
  harvestStatus,
  stageEmoji,
  stageLabel,
  taskProgress,
  yieldByUnit,
} from "@/lib/garden";
import type {
  GrowJournalType,
  GrowTaskDefinition,
  GrowWithDetails,
  Member,
} from "@/lib/types";

type Supabase = ReturnType<typeof createClient>;

const field = "card px-3 py-2 outline-none focus:border-[var(--accent)]";
const mini =
  "rounded-lg border border-[var(--border)] bg-transparent px-2 py-1.5 text-sm outline-none focus:border-[var(--accent)]";

function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  return new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

const JOURNAL_TYPES: { value: GrowJournalType; label: string }[] = [
  { value: "note", label: "Note" },
  { value: "observation", label: "Observation" },
  { value: "germination", label: "Germination" },
  { value: "harvest", label: "Harvest" },
  { value: "issue", label: "Issue" },
];

export function GrowCard({
  grow,
  members,
  today,
  supabase,
  onChanged,
}: {
  grow: GrowWithDetails;
  members: Member[];
  today: string;
  supabase: Supabase;
  onChanged: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const harvest = harvestStatus(grow, today);
  const progress = taskProgress(grow.tasks);
  const germ = daysToGerminate(grow);

  async function patch(patch: Partial<GrowWithDetails>) {
    await supabase.from("grows").update(patch).eq("id", grow.id);
    onChanged();
  }

  async function remove() {
    if (
      !confirm(
        `Delete "${grow.crop}" and its schedule + journal? This can't be undone.`,
      )
    )
      return;
    await supabase.from("grows").delete().eq("id", grow.id);
    onChanged();
  }

  return (
    <div className="card p-3">
      {/* Header */}
      <button
        onClick={() => setExpanded((s) => !s)}
        className="flex w-full items-center gap-3 text-left"
      >
        <span className="text-xl" aria-hidden>
          {stageEmoji(grow.stage)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">
              {grow.crop}
              {grow.variety ? (
                <span className="text-[var(--muted)]"> · {grow.variety}</span>
              ) : null}
            </span>
            {grow.location && (
              <span className="shrink-0 rounded-full bg-[var(--border)] px-2 py-0.5 text-xs text-[var(--muted)]">
                {grow.location}
              </span>
            )}
            <span className="shrink-0 text-xs text-[var(--muted)]">
              {grow.season_year}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-[var(--muted)]">
            <span>{stageLabel(grow.stage)}</span>
            {grow.sow_date && (
              <span>
                · sow{" "}
                {new Date(grow.sow_date + "T00:00:00Z").toLocaleDateString(
                  "en-GB",
                  { day: "numeric", month: "short", timeZone: "UTC" },
                )}
              </span>
            )}
            {harvest && (
              <span
                style={{ color: harvest.soon ? "var(--accent)" : undefined }}
              >
                · {harvest.label}
              </span>
            )}
            {progress.total > 0 && (
              <span>
                · {progress.done}/{progress.total} tasks
              </span>
            )}
          </div>
        </div>
        <span className="shrink-0 text-xs text-[var(--muted)]">
          {expanded ? "▾" : "▸"}
        </span>
      </button>

      {expanded && (
        <div className="mt-3 flex flex-col gap-4 border-t border-[var(--border)] pt-3">
          {/* Stage picker */}
          <label className="flex items-center gap-2 text-sm">
            <span className="text-[var(--muted)]">Stage</span>
            <select
              className={mini}
              value={grow.stage}
              onChange={(e) => patch({ stage: e.target.value as GrowWithDetails["stage"] })}
            >
              {GROW_STAGES.map((s) => (
                <option key={s} value={s}>
                  {stageLabel(s)}
                </option>
              ))}
            </select>
          </label>

          {/* Planned schedule */}
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[var(--bg)] p-3 text-sm sm:grid-cols-4">
            <Fact label="Sow" value={fmtDate(grow.sow_date)} />
            <Fact label="Plant out" value={fmtDate(grow.plant_out_date)} />
            <Fact label="Harvest from" value={fmtDate(grow.expected_harvest_start)} />
            <Fact label="Harvest to" value={fmtDate(grow.expected_harvest_end)} />
          </div>

          {/* Actual milestones — the year-over-year learning fields */}
          <div className="flex flex-col gap-2">
            <div className="text-sm font-semibold">
              What actually happened
              {germ != null && (
                <span className="ml-2 font-normal text-[var(--muted)]">
                  · germinated in {germ} day{germ === 1 ? "" : "s"}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <MilestoneDate
                label="Sown on"
                value={grow.sown_on}
                onSave={(v) => patch({ sown_on: v })}
              />
              <MilestoneDate
                label="Germinated on"
                value={grow.germinated_on}
                onSave={(v) => patch({ germinated_on: v })}
              />
              <MilestoneDate
                label="First harvest"
                value={grow.first_harvest_on}
                onSave={(v) => patch({ first_harvest_on: v })}
              />
            </div>
          </div>

          {/* Task rollup */}
          {grow.tasks.length > 0 && <TaskRollup tasks={grow.tasks} today={today} />}

          {/* Journal */}
          <Journal
            grow={grow}
            members={members}
            supabase={supabase}
            onChanged={onChanged}
          />

          {/* Notes */}
          <NotesEditor
            value={grow.notes ?? ""}
            onSave={(v) => patch({ notes: v || null })}
          />

          {/* Supplies project link */}
          <SuppliesLink grow={grow} supabase={supabase} onChanged={onChanged} />

          {/* Actions */}
          <div className="flex items-center justify-between">
            <button
              onClick={() => patch({ is_archived: !grow.is_archived })}
              className="text-sm text-[var(--muted)] hover:text-[var(--text)]"
            >
              {grow.is_archived ? "↩ Unarchive" : "🗄 Archive"}
            </button>
            <button
              onClick={remove}
              className="text-sm text-[var(--overdue)] hover:underline"
            >
              Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-xs text-[var(--muted)]">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

function MilestoneDate({
  label,
  value,
  onSave,
}: {
  label: string;
  value: string | null;
  onSave: (v: string | null) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
      {label}
      <input
        className={mini}
        type="date"
        defaultValue={value ?? ""}
        key={`${label}:${value ?? ""}`}
        onChange={(e) => onSave(e.target.value || null)}
      />
    </label>
  );
}

function TaskRollup({
  tasks,
  today,
}: {
  tasks: GrowTaskDefinition[];
  today: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="text-sm font-semibold">Schedule</div>
      <div className="flex flex-col divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
        {tasks.map((t) => {
          const open = t.occurrences
            .filter((o) => o.status === "open")
            .sort((a, b) => a.due_date.localeCompare(b.due_date));
          const doneCount = t.occurrences.filter((o) => o.status === "done").length;
          const total = t.occurrences.length;
          const next = open[0];
          const overdue = next ? next.due_date < today : false;
          return (
            <div
              key={t.id}
              className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
            >
              <span
                className="min-w-0 flex-1 truncate"
                style={{ opacity: t.is_active ? 1 : 0.5 }}
              >
                {t.title}
              </span>
              <span className="shrink-0 text-xs text-[var(--muted)]">
                {next ? (
                  <span style={{ color: overdue ? "var(--overdue)" : undefined }}>
                    next {fmtDate(next.due_date)}
                  </span>
                ) : (
                  <span>done</span>
                )}
                {total > 1 && ` · ${doneCount}/${total}`}
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-[var(--muted)]">
        Complete these from the Today / Upcoming lists — they appear there with a
        🌱 marker.
      </p>
    </div>
  );
}

function Journal({
  grow,
  members,
  supabase,
  onChanged,
}: {
  grow: GrowWithDetails;
  members: Member[];
  supabase: Supabase;
  onChanged: () => void;
}) {
  const { activeId } = useActiveMember();
  const [entryDate, setEntryDate] = useState("");
  const [type, setType] = useState<GrowJournalType>("note");
  const [body, setBody] = useState("");
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState("");
  const [busy, setBusy] = useState(false);

  const totals = yieldByUnit(grow.journal);
  const totalStr = Object.entries(totals)
    .map(([u, v]) => `${Math.round(v * 100) / 100} ${u}`)
    .join(" · ");

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim() && !amount) return;
    setBusy(true);
    await supabase.from("grow_journal").insert({
      household_id: grow.household_id,
      grow_id: grow.id,
      entry_date: entryDate || new Date().toISOString().slice(0, 10),
      entry_type: type,
      body: body.trim() || null,
      yield_amount: amount ? Number(amount) : null,
      yield_unit: unit.trim() || null,
      created_by: activeId ?? null,
    });
    setBusy(false);
    setBody("");
    setAmount("");
    setUnit("");
    setType("note");
    setEntryDate("");
    onChanged();
  }

  async function removeEntry(id: string) {
    await supabase.from("grow_journal").delete().eq("id", id);
    onChanged();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="text-sm font-semibold">Journal</div>
        {totalStr && (
          <div className="text-xs text-[var(--muted)]">
            harvested: <span className="text-[var(--text)]">{totalStr}</span>
          </div>
        )}
      </div>

      {grow.journal.length > 0 && (
        <div className="flex flex-col gap-1">
          {grow.journal.map((e) => {
            const who = e.created_by
              ? members.find((m) => m.id === e.created_by)
              : undefined;
            return (
              <div
                key={e.id}
                className="flex items-start gap-2 rounded-xl border border-[var(--border)] p-2 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                    <span>{fmtDate(e.entry_date)}</span>
                    <span className="rounded-full bg-[var(--border)] px-2 py-0.5">
                      {e.entry_type}
                    </span>
                    {e.yield_amount != null && (
                      <span className="text-[var(--text)]">
                        {e.yield_amount} {e.yield_unit || "units"}
                      </span>
                    )}
                    {who && <span>· {who.name}</span>}
                  </div>
                  {e.body && (
                    <p className="mt-0.5 whitespace-pre-wrap">{e.body}</p>
                  )}
                </div>
                <button
                  onClick={() => removeEntry(e.id)}
                  className="shrink-0 px-1 text-[var(--overdue)] hover:opacity-70"
                  aria-label="Delete entry"
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      )}

      <form
        onSubmit={add}
        className="flex flex-col gap-2 rounded-xl border border-dashed border-[var(--border)] p-2"
      >
        <div className="flex flex-wrap gap-2">
          <select
            className={mini}
            value={type}
            onChange={(e) => setType(e.target.value as GrowJournalType)}
          >
            {JOURNAL_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <input
            className={`${mini} w-36`}
            type="date"
            value={entryDate}
            onChange={(e) => setEntryDate(e.target.value)}
            aria-label="Entry date"
          />
        </div>
        <textarea
          className={mini}
          rows={2}
          placeholder="What did you do / see? (e.g. 'first true leaves', 'slugs on the beans')"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        {type === "harvest" && (
          <div className="flex flex-wrap gap-2">
            <input
              className={`${mini} w-24`}
              type="number"
              min={0}
              step="0.1"
              placeholder="Yield"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-label="Yield amount"
            />
            <input
              className={`${mini} w-24`}
              placeholder="kg / pcs"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              aria-label="Yield unit"
            />
          </div>
        )}
        <button
          type="submit"
          disabled={busy}
          className="self-start rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? "Adding…" : "Add entry"}
        </button>
      </form>
    </div>
  );
}

function NotesEditor({
  value,
  onSave,
}: {
  value: string;
  onSave: (v: string) => void;
}) {
  const [text, setText] = useState(value);
  const [dirty, setDirty] = useState(false);
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-semibold">Notes</span>
      <textarea
        className={field}
        rows={2}
        placeholder="Plan, variety source, what to change next year…"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setDirty(true);
        }}
        onBlur={() => {
          if (dirty) {
            onSave(text.trim());
            setDirty(false);
          }
        }}
      />
    </label>
  );
}

function SuppliesLink({
  grow,
  supabase,
  onChanged,
}: {
  grow: GrowWithDetails;
  supabase: Supabase;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function createProject() {
    setBusy(true);
    const { data, error } = await supabase
      .from("projects")
      .insert({
        household_id: grow.household_id,
        title: `${grow.crop} ${grow.season_year} — garden supplies`,
        room: grow.location,
        sort_order: 0,
      })
      .select("id")
      .single();
    if (!error && data) {
      await supabase
        .from("grows")
        .update({ project_id: (data as { id: string }).id })
        .eq("id", grow.id);
    }
    setBusy(false);
    onChanged();
  }

  async function unlink() {
    await supabase.from("grows").update({ project_id: null }).eq("id", grow.id);
    onChanged();
  }

  if (grow.project_id) {
    return (
      <div className="flex items-center justify-between rounded-xl bg-[var(--bg)] p-3 text-sm">
        <span>
          🧺 Supplies list linked —{" "}
          <a href="/projects" className="text-[var(--accent)] hover:underline">
            open in Projects
          </a>
        </span>
        <button
          onClick={unlink}
          className="text-xs text-[var(--muted)] hover:text-[var(--text)]"
        >
          unlink
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={createProject}
      disabled={busy}
      className="self-start text-sm text-[var(--accent)] hover:underline disabled:opacity-50"
    >
      {busy ? "Creating…" : "＋ Add a supplies / cost list (project)"}
    </button>
  );
}
