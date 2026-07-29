export type ItemKind = "task" | "event";
export type ItemScope = "personal" | "group";
export type RecurrenceType = "none" | "on_completion" | "fixed";
export type IntervalUnit = "day" | "week" | "month";
export type OccurrenceStatus = "open" | "done" | "skipped";
export type GrowStage =
  | "planned"
  | "preparing"
  | "sowing"
  | "growing"
  | "harvesting"
  | "done";
export type GrowAnchor = "last_frost" | "sow" | "plant_out" | "harvest";
export type GrowJournalType =
  | "note"
  | "observation"
  | "germination"
  | "harvest"
  | "issue";

export interface Household {
  id: string;
  name: string;
  timezone: string;
}

export interface Member {
  id: string;
  household_id: string;
  name: string;
  color: string | null;
  is_child: boolean;
  sort_order: number;
}

export interface Category {
  id: string;
  household_id: string;
  name: string;
  color: string | null;
  icon: string | null;
  sort_order: number;
}

export interface TaskDefinition {
  id: string;
  household_id: string;
  title: string;
  notes: string | null;
  category_id: string | null;
  kind: ItemKind;
  completable: boolean;
  scope: ItemScope;
  owner_member_id: string | null;
  default_assignee_id: string | null;
  recurrence_type: RecurrenceType;
  start_date: string | null;
  interval_count: number | null;
  interval_unit: IntervalUnit | null;
  fixed_rule: FixedRule | null;
  is_active: boolean;
  grow_id: string | null;
  grow_stage: GrowStage | null;
}

export interface FixedRule {
  weekdays?: number[]; // 0=Sun .. 6=Sat
  dates?: string[]; // YYYY-MM-DD
}

export interface TaskOccurrence {
  id: string;
  household_id: string;
  definition_id: string;
  due_date: string; // YYYY-MM-DD
  status: OccurrenceStatus;
  assignee_id: string | null;
  notes: string | null;
  completed_at: string | null;
  completed_by: string | null;
}

// An occurrence joined with the fields we need from its definition for display.
export interface OccurrenceWithDefinition extends TaskOccurrence {
  definition: Pick<
    TaskDefinition,
    | "title"
    | "notes"
    | "kind"
    | "completable"
    | "scope"
    | "owner_member_id"
    | "category_id"
    | "recurrence_type"
    | "interval_count"
    | "interval_unit"
    | "grow_id"
    | "grow_stage"
  >;
}

export interface HouseholdContext {
  household: Household;
  members: Member[];
  categories: Category[];
}

export interface Project {
  id: string;
  household_id: string;
  title: string;
  description: string | null;
  room: string | null;
  base_cost: number;
  sort_order: number;
  is_done: boolean;
  created_at: string;
}

export interface ProjectPart {
  id: string;
  household_id: string;
  project_id: string;
  title: string;
  store: string | null;
  url: string | null;
  unit_price: number;
  quantity: number;
  is_bought: boolean;
  sort_order: number;
}

// A project with its parts, as loaded for the board.
export interface ProjectWithParts extends Project {
  parts: ProjectPart[];
}

export interface ShoppingItem {
  id: string;
  household_id: string;
  name: string;
  note: string | null;
  is_bought: boolean;
  created_at: string;
}

export interface Recipe {
  id: string;
  household_id: string;
  title: string;
  description: string | null;
  category: string | null;
  recipe_yield: string | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  source: string | null;
  is_favorite: boolean;
  is_archived: boolean;
  created_at: string;
}

export interface RecipeIngredient {
  id: string;
  household_id: string;
  recipe_id: string;
  amount: string | null;
  name: string;
  sort_order: number;
}

export interface RecipeStep {
  id: string;
  household_id: string;
  recipe_id: string;
  body: string;
  sort_order: number;
}

// A recipe with its ingredients and steps, as loaded for the board.
export interface RecipeWithDetails extends Recipe {
  ingredients: RecipeIngredient[];
  steps: RecipeStep[];
}

// --- Garden (greenhouse / food production) -------------------------------

export interface GardenSettings {
  household_id: string;
  last_frost_date: string; // YYYY-MM-DD
  first_fall_frost_date: string; // YYYY-MM-DD
  updated_at: string;
}

export interface GrowTemplate {
  id: string;
  household_id: string;
  crop: string;
  name: string;
  direct_sow: boolean;
  sow_offset_days: number | null;
  plant_out_offset_days: number;
  days_to_maturity: number;
  harvest_window_days: number;
  default_location: string | null;
  notes: string | null;
  sort_order: number;
}

export interface Grow {
  id: string;
  household_id: string;
  crop: string;
  variety: string | null;
  location: string | null;
  season_year: number;
  template_id: string | null;
  stage: GrowStage;
  last_frost_date: string | null;
  sow_date: string | null;
  plant_out_date: string | null;
  expected_harvest_start: string | null;
  expected_harvest_end: string | null;
  days_to_maturity: number | null;
  sown_on: string | null;
  germinated_on: string | null;
  first_harvest_on: string | null;
  notes: string | null;
  project_id: string | null;
  is_archived: boolean;
  sort_order: number;
  created_at: string;
}

export interface GrowJournalEntry {
  id: string;
  household_id: string;
  grow_id: string;
  entry_date: string;
  entry_type: GrowJournalType;
  body: string | null;
  yield_amount: number | null;
  yield_unit: string | null;
  created_by: string | null;
  created_at: string;
}

// One of a grow's spawned task_definitions plus its occurrences' status, used
// to show schedule progress on a grow card.
export interface GrowTaskDefinition {
  id: string;
  title: string;
  grow_stage: GrowStage | null;
  is_active: boolean;
  occurrences: { id: string; due_date: string; status: OccurrenceStatus }[];
}

// A grow with everything the board needs: its journal and its task rollup.
export interface GrowWithDetails extends Grow {
  journal: GrowJournalEntry[];
  tasks: GrowTaskDefinition[];
}
