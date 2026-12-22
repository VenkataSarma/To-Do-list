/**
 * TaskFlow advisor engine - v3.
 *
 * Single trained artifact: `advisor-model.json`, produced by
 * `ml/train_advisor.py` from the user's own `household.xlsx` history.
 *
 * Three ideas drive every recommendation:
 *  1. The task's own history for that priority (empirical completion curve).
 *  2. Daily burden learned from the data: 0-2 open tasks -> 22% late,
 *     11+ open tasks -> 72% late.
 *  3. The user's daily check-in: sleep quality + working hours -> effective
 *     capacity. If that day is overloaded, recommend an extension for time
 *     constraints, not because of priority alone.
 *
 * A task with no history at all is NOT scored as a recommendation. It is
 * marked `needsIntrospection` so the UI asks importance and confidence first.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- artifact

interface QuantileSummary {
  p25: number;
  p50: number;
  p60: number;
  p80: number;
  p90: number;
}

interface PriorityStats {
  n: number;
  lateRate: number;
  lead: QuantileSummary;
  duration: QuantileSummary;
  delay: QuantileSummary;
  durationQuantiles: number[];
  typicalExtensionDays: number;
  estimatedMinutes: number;
}

interface BucketStats {
  label: string;
  n: number;
  lateRate: number;
  duration: QuantileSummary;
  delay: QuantileSummary;
}

interface TaskStats {
  taskId: string;
  task: string;
  n: number;
  lateRate: number;
  overall: PriorityStats;
  byPriority: Record<string, PriorityStats>;
}

interface LateModel {
  referenceTask: string;
  referencePriority: string;
  referenceLeadBucket: string;
  referenceBurdenBucket: string;
  featureNames: string[];
  intercept: number;
  coefficients: Record<string, number>;
  leadBucketMapping: Array<{ label: string; min: number; max: number }>;
  burdenBucketMapping: Array<{ label: string; min: number; max: number }>;
  random_split?: Record<string, number | null>;
  time_split?: Record<string, number | null>;
}

interface AdvisorArtifact {
  version: string;
  trainedAt: string;
  dataset: {
    source: string;
    rows: number;
    usedRows: number;
    droppedRows: number;
    missingCompletionDates: number;
    dateRange: { start: string; end: string };
    taskTypes: number;
    priorityCounts: Record<string, number>;
    lateRate: number;
  };
  methodology: Record<string, string>;
  priorityPercentiles: Record<string, number>;
  sleepFactors: Record<string, number>;
  capacityDefaults: { workingHours: number; sleepQuality: string };
  globalByPriority: Record<string, PriorityStats>;
  global: PriorityStats;
  burdenBuckets: BucketStats[];
  leadBuckets: BucketStats[];
  tasks: TaskStats[];
  lateModel: LateModel;
  insights: Record<string, any>;
}

function loadArtifact(): AdvisorArtifact {
  const candidates = [
    path.join(here, 'advisor-model.json'),
    path.join(here, '..', '..', 'src', 'intelligence', 'advisor-model.json'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as AdvisorArtifact;
    }
  }
  throw new Error('advisor-model.json is missing. Run: python ml/train_advisor.py');
}

const A = loadArtifact();

/** Household task names learned from the attached dataset. */
export interface TaskCatalogEntry {
  taskId: string;
  title: string;
}

export const TASK_CATALOG: TaskCatalogEntry[] = A.tasks
  .map((t) => ({ taskId: t.taskId, title: t.task }))
  .sort((a, b) => a.title.localeCompare(b.title));

// ---------------------------------------------------------------- public types

export type DeadlineFit = 'none' | 'overdue' | 'tight' | 'matched' | 'comfortable';
export type ScheduleFit = 'none' | 'incomplete' | 'past' | 'after_deadline' | 'too_short' | 'fits' | 'generous';

export interface DailyState {
  sleepQuality: string;
  workingHours: number;
  date: string;
}

export interface DayLoad {
  date: string;
  taskCount: number;
  minutes: number;
  highPriorityCount: number;
  titles: string[];
}

export interface RecommendInput {
  title: string;
  description?: string | null;
  priority?: string | null;
  status?: string | null;
  categoryId?: number | null;
  categoryName?: string | null;
  createdAt?: string | null;
  deadline?: string | null;
  scheduledDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  estimatedDuration?: number | null;
  progress?: number | null;
  teamId?: number | null;
  teamName?: string | null;
  isFirstTask?: boolean;
  willCompleteByDeadline?: boolean | null;
}

export interface WorkloadSnapshot {
  openTasks: number;
  overdue: number;
  dueSoon: number;
  highPriority: number;
  inProgress: number;
  plannedHours: number;
  teamOpenTasks?: number;
  teamOverdue?: number;
  teamDueSoon?: number;
}

export interface HistorySample {
  title: string;
  priority: string | null;
  durationDays: number;
  delayDays: number;
  deadline: string | null;
  completedAt: string | null;
}

export interface HistorySnapshot {
  completedWithDeadline: number;
  completedLate: number;
  lateRate: number;
  smoothedLateRate: number;
  avgDelayDays: number;
  avgDurationDays: number;
  samples: HistorySample[];
}

export interface Reason {
  code: string;
  title: string;
  detail: string;
  direction: 'increases' | 'decreases' | 'neutral';
  impactPoints: number;
}

export interface ScheduleAssessment {
  status: ScheduleFit;
  label: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  scheduledMinutes: number | null;
  expectedMinutes: number;
  advice: string;
}

export interface CapacityAssessment {
  sleepQuality: string;
  sleepFactor: number;
  workingHours: number;
  effectiveHours: number;
  capacityMinutes: number;
  dueThatDay: number;
  dueMinutes: number;
  newTaskMinutes: number;
  plannedMinutes: number;
  overloadMinutes: number;
  overloadDays: number;
}

export interface HistoryAssessment {
  matched: boolean;
  source: 'dataset' | 'personal' | 'blended' | 'none';
  task: string | null;
  taskId: string | null;
  count: number;
  personalCount: number;
  personalOnTimeCount: number;
  lateRate: number | null;
  typicalDays: number | null;
  typicalExtensionDays: number | null;
  note: string;
}

export interface Prediction {
  needsIntrospection: boolean;
  onTimeProbability: number;
  delayProbability: number;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  deadlineFit: DeadlineFit;
  expectedDurationDays: number;
  expectedDurationLabel: string;
  durationRangeDays: [number, number];
  durationRangeLabel: string;
  expectedCompletionDate: string | null;
  suggestedDeadline: string | null;
  suggestedExtensionDays: number;
  suggestedExtensionMinutes: number;
  suggestedExtensionLabel: string;
  deadlineAdvice: string;
  confidence: 'low' | 'medium' | 'high';
  dataPointsUsed: number;
  burdenBucket: string;
  burdenLateRate: number;
  capacity: CapacityAssessment;
}

export interface Recommendation {
  engine: {
    name: string;
    version: string;
    trainedAt: string;
    dataset: AdvisorArtifact['dataset'];
    models: { late: string; history: string; burden: string; capacity: string };
    metrics: { lateAuc: number | null; lateAccuracy: number | null; lateBrier: number | null };
  };
  input: {
    title: string;
    priority: string;
    leadDays: number | null;
    createdAt: string | null;
    deadline: string | null;
  };
  prediction: Prediction;
  reasons: Reason[];
  history: HistoryAssessment;
  schedule: ScheduleAssessment;
  workload: WorkloadSnapshot;
  daily: DailyState | null;
  dayLoad: DayLoad;
}

// ---------------------------------------------------------------- helpers

function round(n: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function sigmoid(x: number): number {
  return x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x));
}

function toDate(v?: string | Date | null): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function daysBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / DAY_MS;
}

function isoDay(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function localDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDurationDays(days: number): string {
  const minutes = Math.round(days * 1440);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) return `${round(minutes / 60, 1)} hour${minutes < 120 ? '' : 's'}`;
  return `${round(days, 1)} day${Math.abs(days - 1) < .05 ? '' : 's'}`;
}

function formatDurationMinutes(minutes: number): string {
  return formatDurationDays(minutes / 1440);
}

function normalizePriority(p?: string | null): 'Low' | 'Medium' | 'High' | 'Critical' {
  if (p === 'Urgent') return 'Critical';
  return p === 'Low' || p === 'High' || p === 'Critical' ? p : 'Medium';
}

const TITLE_STOPWORDS = new Set([
  'the', 'a', 'an', 'to', 'for', 'of', 'and', 'or', 'in', 'on', 'at', 'with',
  'my', 'our', 'your', 'task', 'tasks', 'new', 'do', 'some', 'this', 'that',
  'about', 'into', 'from', 'by', 'up', 'out', 'it', 'is', 'be',
]);

function stemToken(t: string): string {
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith('ed')) return t.slice(0, -2);
  if (t.length > 4 && t.endsWith('es')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s')) return t.slice(0, -1);
  return t;
}

function tokens(title: string): string[] {
  return (title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map(t => stemToken(t.trim()))
    .filter(t => t.length >= 3 && !TITLE_STOPWORDS.has(t));
}

function overlap(a: string[], b: string[]): { score: number; shared: number; equal: boolean } {
  const sa = new Set(a);
  const sb = new Set(b);
  if (!sa.size || !sb.size) return { score: 0, shared: 0, equal: false };
  let shared = 0;
  for (const t of sa) if (sb.has(t)) shared += 1;
  const union = new Set([...sa, ...sb]).size;
  const equal = a.length === b.length && shared === a.length;
  const score = equal ? 1 : union ? shared / union : 0;
  return { score, shared, equal };
}

function quantile(values: number[], q: number): number {
  if (!values?.length) return 0;
  const pos = clamp(q, 0, 1) * (values.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return values[lo] + (values[hi] - values[lo]) * (pos - lo);
}

function quantileOfSamples(samples: HistorySample[], field: 'durationDays' | 'delayDays', q: number): number {
  const values = samples
    .map(s => s[field])
    .filter(v => Number.isFinite(v))
    .sort((a, b) => a - b);
  return quantile(values, q);
}

function bucketFor(value: number, mapping: Array<{ label: string; min: number; max: number }>): string {
  for (const b of mapping) if (value >= b.min && value <= b.max) return b.label;
  return mapping[mapping.length - 1].label;
}

function riskLevel(p: number): 'low' | 'medium' | 'high' | 'critical' {
  if (p >= .6) return 'critical';
  if (p >= .4) return 'high';
  if (p >= .22) return 'medium';
  return 'low';
}

const RISK_LABEL: Record<string, string> = {
  low: 'Likely to finish on time',
  medium: 'Some risk of slipping',
  high: 'Likely to slip',
  critical: 'Very likely to slip',
};

function scheduleStatusLabel(s: ScheduleFit): string {
  return {
    none: 'No scheduled block',
    incomplete: 'Schedule incomplete',
    past: 'Scheduled time has passed',
    after_deadline: 'Block ends after deadline',
    too_short: 'Block shorter than the work',
    fits: 'Scheduled block fits',
    generous: 'Comfortable scheduled block',
  }[s];
}

// ---------------------------------------------------------------- DB context

function completedSamples(rows: any[]): HistorySample[] {
  return rows.map(r => ({
    title: r.title,
    priority: r.priority ?? null,
    durationDays: r.completedAt && r.createdAt ? daysBetween(r.createdAt, r.completedAt) : 0,
    delayDays: r.deadline && r.completedAt ? daysBetween(r.deadline, r.completedAt) : 0,
    deadline: r.deadline?.toISOString?.() ?? null,
    completedAt: r.completedAt?.toISOString?.() ?? null,
  }));
}

export async function loadUserContext(
  prisma: any,
  userId: number,
  opts: { excludeTaskId?: number } = {}
) {
  const notSelf = opts.excludeTaskId ? { id: { not: opts.excludeTaskId } } : {};
  const now = new Date();
  const soon = new Date(now.getTime() + 3 * DAY_MS);

  const completed = await prisma.task.findMany({
    where: { userId, status: 'Completed', deadline: { not: null }, completedAt: { not: null }, ...notSelf },
    orderBy: { completedAt: 'desc' },
    take: 300,
  });
  const samples = completedSamples(completed);
  const late = samples.filter(s => s.delayDays > 0).length;
  const avgDelay = samples.length ? samples.reduce((a, s) => a + s.delayDays, 0) / samples.length : 0;
  const avgDuration = samples.length ? samples.reduce((a, s) => a + s.durationDays, 0) / samples.length : 0;
  const rate = samples.length ? late / samples.length : 0;
  const smoothed = samples.length
    ? (late + 8 * A.dataset.lateRate) / (samples.length + 8)
    : A.dataset.lateRate;

  const open: any[] = await prisma.task.findMany({
    where: { userId, status: { notIn: ['Completed', 'Skipped'] }, ...notSelf },
    select: { deadline: true, priority: true, status: true, estimatedDuration: true, progress: true },
  });
  const highRank = (p: string) => p === 'High' || p === 'Critical' || p === 'Urgent';
  const workload: WorkloadSnapshot = {
    openTasks: open.length,
    overdue: open.filter(t => t.deadline && t.deadline.getTime() < now.getTime()).length,
    dueSoon: open.filter(t => t.deadline && t.deadline.getTime() >= now.getTime() && t.deadline.getTime() <= soon.getTime()).length,
    highPriority: open.filter(t => highRank(t.priority)).length,
    inProgress: open.filter(t => t.status === 'In Progress').length,
    plannedHours: round(open.reduce((a, t) => a + (t.estimatedDuration ?? 60), 0) / 60, 2),
  };

  return {
    history: {
      completedWithDeadline: samples.length,
      completedLate: late,
      lateRate: round(rate, 3),
      smoothedLateRate: round(smoothed, 3),
      avgDelayDays: round(avgDelay, 2),
      avgDurationDays: round(avgDuration, 2),
      samples,
    } as HistorySnapshot,
    workload,
  };
}

export async function loadTeamWorkload(prisma: any, teamId: number, excludeTaskId?: number) {
  const now = new Date();
  const soon = new Date(now.getTime() + 3 * DAY_MS);
  const notSelf = excludeTaskId ? { id: { not: excludeTaskId } } : {};
  const tasks: any[] = await prisma.task.findMany({
    where: { teamId, status: { notIn: ['Completed', 'Skipped'] }, ...notSelf },
    select: { deadline: true, priority: true },
  });
  return {
    teamOpenTasks: tasks.length,
    teamOverdue: tasks.filter(t => t.deadline && t.deadline.getTime() < now.getTime()).length,
    teamDueSoon: tasks.filter(t => t.deadline && t.deadline.getTime() >= now.getTime() && t.deadline.getTime() <= soon.getTime()).length,
  };
}

export async function loadDailyState(prisma: any, userId: number, now = new Date()): Promise<DailyState | null> {
  const date = localDate(now);
  const row = await prisma.dailyCheckIn.findUnique({
    where: { userId_date: { userId, date } },
  });
  if (!row) return null;
  return { date, sleepQuality: row.sleepQuality, workingHours: row.workingHours };
}

export async function loadDayLoad(
  prisma: any,
  userId: number,
  date: Date,
  excludeTaskId?: number
): Promise<DayLoad> {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const end = new Date(start.getTime() + DAY_MS);
  const notSelf = excludeTaskId ? { id: { not: excludeTaskId } } : {};
  const memberships = await prisma.teamMember.findMany({ where: { userId }, select: { teamId: true } });
  const teamIds = memberships.map((m: any) => m.teamId);
  const or: any[] = [{ userId, teamId: null }];
  if (teamIds.length) or.push({ teamId: { in: teamIds } });

  const tasks = await prisma.task.findMany({
    where: {
      AND: [
        { OR: or },
        { status: { notIn: ['Completed', 'Skipped'] } },
        {
          OR: [
            { deadline: { gte: start, lt: end } },
            { scheduledDate: { gte: start, lt: end } },
          ],
        },
        notSelf,
      ],
    },
    select: { title: true, priority: true, estimatedDuration: true, deadline: true, scheduledDate: true },
  });

  const minutes = tasks.reduce((a: number, t: any) => a + (t.estimatedDuration > 0 ? t.estimatedDuration : 60), 0);
  return {
    date: localDate(date),
    taskCount: tasks.length,
    minutes,
    highPriorityCount: tasks.filter((t: any) => highPriority(t.priority)).length,
    titles: tasks.slice(0, 8).map((t: any) => t.title),
  };
}

function highPriority(p?: string | null): boolean {
  return p === 'High' || p === 'Critical' || p === 'Urgent';
}

// ---------------------------------------------------------------- scoring

function matchDatasetTask(title: string): TaskStats | null {
  const target = tokens(title);
  if (!target.length) return null;
  let best: { s: TaskStats; score: number } | null = null;
  for (const s of A.tasks) {
    const o = overlap(target, tokens(s.task));
    const usable = o.equal || o.shared >= 2 || (o.shared >= 1 && Math.min(target.length, tokens(s.task).length) === 1);
    if (!usable || o.score < .45) continue;
    if (!best || o.score > best.score) best = { s, score: o.score };
  }
  return best?.s ?? null;
}

function matchPersonal(title: string, samples: HistorySample[]): HistorySample[] {
  const target = tokens(title);
  if (!target.length) return [];
  return samples.filter(s => {
    const o = overlap(target, tokens(s.title));
    return o.equal || o.shared >= 2 || (o.shared >= 1 && Math.min(target.length, tokens(s.title).length) === 1);
  });
}

function modelLateProbability(
  taskId: string | null,
  priority: string,
  leadBucket: string,
  burdenBucket: string,
  weekend: boolean
): number {
  const names = A.lateModel.featureNames;
  let logit = A.lateModel.intercept;
  for (const name of names) {
    let active = false;
    if (name.startsWith('task=')) active = Boolean(taskId) && name.slice(5) === taskId;
    else if (name.startsWith('priority=')) active = name.slice(9) === priority;
    else if (name.startsWith('bucket=')) active = name.slice(7) === leadBucket;
    else if (name.startsWith('burden=')) active = name.slice(7) === burdenBucket;
    else if (name === 'is_weekend') active = weekend;
    if (active) logit += A.lateModel.coefficients[name] ?? 0;
  }
  return clamp(sigmoid(logit), .01, .99);
}

function assessSchedule(input: RecommendInput, expectedMinutes: number, deadline: Date | null, now: Date): ScheduleAssessment {
  const base = (status: ScheduleFit, advice: string): ScheduleAssessment => ({
    status,
    label: scheduleStatusLabel(status),
    scheduledStart: null,
    scheduledEnd: null,
    scheduledMinutes: null,
    expectedMinutes,
    advice,
  });
  const date = toDate(input.scheduledDate);
  if (!date && !input.startTime && !input.endTime) return base('none', 'No scheduled block was set, so the deadline check is based on your available hours only.');
  const parse = (v?: string | null) => {
    if (!v) return null;
    const m = /^(\d{1,2}):(\d{2})/.exec(v);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const startMin = parse(input.startTime);
  const endMin = parse(input.endTime);
  if (startMin == null || endMin == null) return base('incomplete', 'Add both a start and end time to check the scheduled block.');
  const start = new Date(date ?? now);
  start.setHours(Math.floor(startMin / 60), startMin % 60, 0, 0);
  const end = new Date(date ?? now);
  end.setHours(Math.floor(endMin / 60), endMin % 60, 0, 0);
  const minutes = Math.max(0, (end.getTime() - start.getTime()) / 60_000);
  const common = {
    scheduledStart: start.toISOString(),
    scheduledEnd: end.toISOString(),
    scheduledMinutes: Math.round(minutes),
    expectedMinutes,
  };
  if (start.getTime() < now.getTime() && input.status !== 'In Progress') {
    return { ...base('past', 'The scheduled start has already passed. Move the block to a future time.'), ...common };
  }
  if (deadline && end.getTime() > deadline.getTime()) {
    return { ...base('after_deadline', 'The scheduled block finishes after the deadline. Move it earlier or extend the deadline.'), ...common };
  }
  if (minutes + 1 < expectedMinutes) {
    return { ...base('too_short', `The ${formatDurationMinutes(minutes)} block is shorter than the expected ${formatDurationMinutes(expectedMinutes)}. Split it into sessions or extend the block.`), ...common };
  }
  return {
    ...base(minutes >= expectedMinutes * 1.5 ? 'generous' : 'fits', 'The scheduled block is long enough for the expected work.'),
    ...common,
  };
}

// ---------------------------------------------------------------- main

export function buildRecommendation(
  input: RecommendInput,
  context: {
    history: HistorySnapshot;
    workload: WorkloadSnapshot;
    daily?: DailyState | null;
    dayLoad?: DayLoad | null;
  },
  now = new Date()
): Recommendation {
  const priority = normalizePriority(input.priority);
  const created = toDate(input.createdAt) ?? now;
  const deadline = toDate(input.deadline);
  const progress = clamp(input.progress ?? 0, 0, 100);
  const leadDays = deadline ? daysBetween(created, deadline) : null;
  const overdueByDay = deadline
    ? new Date(deadline.getFullYear(), deadline.getMonth(), deadline.getDate(), 23, 59, 59, 999).getTime() < now.getTime()
    : false;

  const datasetMatch = matchDatasetTask(input.title || '');
  const personalMatches = matchPersonal(input.title || '', context.history.samples ?? []);
  const personalN = personalMatches.length;
  const personalLateN = personalMatches.filter(s => s.delayDays > 0).length;
  const personalOnTimeN = personalN - personalLateN;

  const percentile = A.priorityPercentiles[priority] ?? .6;
  const globalStats = A.globalByPriority[priority] ?? A.global;
  let stats: PriorityStats = globalStats;
  let source: HistoryAssessment['source'] = 'none';

  if (datasetMatch && personalN > 0) {
    // Blend the household pattern with even one real completion of this task.
    const w = clamp(personalN / (personalN + 5), .2, .7);
    const ds = datasetMatch.byPriority[priority] ?? datasetMatch.overall;
    const grid = ds.durationQuantiles.map((v, i) =>
      v * (1 - w) + quantileOfSamples(personalMatches, 'durationDays', i / 100) * w
    );
    stats = {
      ...ds,
      n: ds.n + personalN,
      lateRate: (ds.lateRate * ds.n + personalLateN) / Math.max(1, ds.n + personalN),
      durationQuantiles: grid,
      typicalExtensionDays: personalLateN > 0
        ? quantileOfSamples(personalMatches.filter(s => s.delayDays > 0), 'delayDays', .5)
        : ds.typicalExtensionDays,
    };
    source = 'blended';
  } else if (datasetMatch) {
    stats = datasetMatch.byPriority[priority] ?? datasetMatch.overall;
    source = 'dataset';
  } else if (personalN > 0) {
    const grid = Array.from({ length: 101 }, (_, i) =>
      quantileOfSamples(personalMatches, 'durationDays', i / 100)
    );
    const typicalPersonalDays = quantileOfSamples(personalMatches, 'durationDays', .5);
    stats = {
      ...globalStats,
      n: personalN,
      lateRate: personalLateN / personalN,
      durationQuantiles: grid,
      typicalExtensionDays: personalLateN > 0
        ? quantileOfSamples(personalMatches.filter(s => s.delayDays > 0), 'delayDays', .5)
        : 0,
      estimatedMinutes: clamp(typicalPersonalDays * 120, 30, 480),
    };
    source = 'personal';
  }

  const matched = source !== 'none';
  const minDurationDays = 5 / 1440; // 5 minutes floor (avoids zero/instant from bad timestamps)
  const expectedDurationDays = Math.max(minDurationDays, quantile(stats.durationQuantiles, percentile));
  const typicalDays = Math.max(minDurationDays, quantile(stats.durationQuantiles, .5));
  const rangeLow = Math.max(minDurationDays, quantile(stats.durationQuantiles, .25));
  const rangeHigh = Math.max(rangeLow, quantile(stats.durationQuantiles, .9));
  const dataPoints = source === 'blended' ? (datasetMatch?.n ?? 0) + personalN
    : source === 'dataset' ? datasetMatch?.n ?? 0
      : source === 'personal' ? personalN : 0;

  // Learned late probability + burden evidence + personal track record.
  const burden = context.workload.openTasks + (context.workload.teamOpenTasks ?? 0);
  const burdenBucket = bucketFor(burden, A.lateModel.burdenBucketMapping);
  const leadBucket = leadDays == null ? '1' : bucketFor(leadDays, A.lateModel.leadBucketMapping);
  let lateP = modelLateProbability(
    datasetMatch?.taskId ?? null,
    priority,
    leadBucket,
    burdenBucket,
    created.getDay() === 0 || created.getDay() === 6
  );
  const burdenStats = A.burdenBuckets.find(b => b.label === burdenBucket);
  if (burdenStats) lateP = .7 * lateP + .3 * burdenStats.lateRate;
  if (context.history.completedWithDeadline >= 3) {
    const w = clamp(context.history.completedWithDeadline / (context.history.completedWithDeadline + 7), 0, .6);
    lateP = (1 - w) * lateP + w * context.history.smoothedLateRate;
  }
  // This task's own outcome is stronger evidence than the general rate. Even a
  // single previous completion should change the advice next time.
  if (personalN > 0) {
    const priorWeight = .6;
    lateP = clamp((personalLateN + priorWeight * lateP) / (personalN + priorWeight), .01, .97);
  }

  // Daily capacity from the check-in. Sleep is a transparent multiplier.
  const daily = context.daily ?? null;
  const sleepQuality = daily?.sleepQuality ?? A.capacityDefaults.sleepQuality;
  const sleepFactor = A.sleepFactors[sleepQuality] ?? 1;
  const workingHours = clamp(daily?.workingHours ?? A.capacityDefaults.workingHours, 0, 16);
  const effectiveHours = clamp(workingHours * sleepFactor, .5, 16);
  const capacityMinutes = effectiveHours * 60;
  const dayLoad = context.dayLoad ?? {
    date: localDate(deadline ?? now),
    taskCount: 0, minutes: 0, highPriorityCount: 0, titles: [],
  };
  const newTaskMinutes = input.estimatedDuration && input.estimatedDuration > 0
    ? input.estimatedDuration
    : (stats as any).estimatedMinutes ?? clamp(expectedDurationDays * 120, 30, 480);
  const plannedMinutes = dayLoad.minutes + newTaskMinutes;
  const overloadMinutes = Math.max(0, plannedMinutes - capacityMinutes);
  const overloadDays = overloadMinutes > 0
    ? Math.max(1, Math.ceil(overloadMinutes / Math.max(60, capacityMinutes)))
    : 0;
  if (overloadDays > 0) lateP = clamp(lateP + .12 * overloadDays, .01, .97);
  if (overdueByDay) lateP = .98;

  const onTime = clamp(1 - lateP, .01, .99);
  const deadlineFit: DeadlineFit = !deadline ? 'none'
    : overdueByDay ? 'overdue'
      : onTime >= .8 ? 'comfortable' : onTime >= .6 ? 'matched' : 'tight';

  const elapsed = Math.max(0, daysBetween(created, now));
  const remaining = Math.max(.02, expectedDurationDays * (1 - progress / 100) - elapsed);
  const completion = new Date(now.getTime() + remaining * DAY_MS);
  const extensionDays = !deadline ? 0 : overloadDays > 0 ? overloadDays : lateP >= .65 ? 1 : 0;
  const extensionBase = deadline && deadline.getTime() < now.getTime() ? now : deadline;
  const suggested = extensionBase && extensionDays > 0
    ? new Date(extensionBase.getTime() + extensionDays * DAY_MS)
    : deadline ?? completion;

  const needsIntrospection = !matched;
  const confidence: 'low' | 'medium' | 'high' =
    dataPoints >= 20 ? 'high' : dataPoints >= 5 ? 'medium' : 'low';

  const reasons: Reason[] = [];
  const push = (code: string, title: string, detail: string, direction: Reason['direction'], points: number) =>
    reasons.push({ code, title, detail, direction, impactPoints: round(points, 1) });
  const matchedName = datasetMatch?.task ?? personalMatches[0]?.title ?? input.title;

  if (matched) {
    const ownRecord = personalN > 0
      ? `, ${personalOnTimeN} of ${personalN} of your own completions on time`
      : '';
    push(
      'task_history',
      `Your history: ${matchedName}`,
      `${dataPoints} similar completion${dataPoints === 1 ? '' : 's'} at ${priority} priority${ownRecord}; typically ${formatDurationDays(typicalDays)}, ${Math.round((stats.lateRate ?? 0) * 100)}% late, usual extension ${formatDurationDays(stats.typicalExtensionDays)}.`,
      (stats.lateRate ?? 0) >= .5 ? 'increases' : 'decreases',
      Math.min(20, 4 + dataPoints / 10)
    );
    if (personalN > 0) {
      const allOnTime = personalOnTimeN === personalN;
      push(
        'personal_outcome',
        allOnTime ? `You finished “${matchedName}” on time before` : `Your past “${matchedName}” completions slipped`,
        `${personalOnTimeN} of ${personalN} previous completion${personalN === 1 ? '' : 's'} met the deadline. ${allOnTime ? 'That makes on-time completion more likely again.' : 'Plan with that track record in mind.'}`,
        allOnTime ? 'decreases' : 'increases',
        allOnTime ? -10 : 10
      );
    }
  } else {
    const confidenceAnswer = input.willCompleteByDeadline == null
      ? 'Tell us whether you are confident you can finish by the deadline.'
      : input.willCompleteByDeadline
        ? 'You said you expect to finish by the deadline.'
        : 'You said you are not sure you can finish by the deadline.';
    push(
      'new_task',
      'This is a new task',
      `Nothing in your history looks like this yet. ${confidenceAnswer} We will check the real outcome next time.`,
      'neutral',
      0
    );
  }

  const burdenRate = burdenStats?.lateRate ?? A.global.lateRate;
  push(
    'daily_burden',
    `Daily burden: ${burden} open task${burden === 1 ? '' : 's'}`,
    `In your history, tasks added with this many open tasks were late ${Math.round(burdenRate * 100)}% of the time.`,
    burdenRate >= .5 ? 'increases' : 'decreases',
    Math.round(burdenRate * 20)
  );

  push(
    'capacity',
    `Today's capacity: ${round(effectiveHours, 1)} effective hours`,
    `Check-in: ${sleepQuality} sleep (x${sleepFactor}) and ${workingHours} working hours. ${dayLoad.taskCount} task${dayLoad.taskCount === 1 ? '' : 's'} due/scheduled that day need about ${formatDurationMinutes(dayLoad.minutes)} plus ${formatDurationMinutes(newTaskMinutes)} for this one.`,
    overloadDays > 0 ? 'increases' : 'decreases',
    overloadDays > 0 ? 15 : 3
  );

  if (highPriority(input.priority)) {
    push(
      'importance',
      `${priority} priority`,
      `Planning at the ${Math.round(percentile * 100)}th percentile of the matching history. Priority never creates an extension by itself; time constraints do.`,
      'increases',
      3
    );
  }

  if (overdueByDay) {
    push(
      'overdue_deadline',
      'Deadline day has passed',
      'The deadline day has already passed, so it cannot be met now. The on-time probability is therefore near zero until you move the deadline to a future day.',
      'increases',
      40
    );
  }

  const schedule = assessSchedule(input, newTaskMinutes, deadline, now);
  if (schedule.status === 'too_short' || schedule.status === 'after_deadline' || schedule.status === 'past') {
    push('schedule', schedule.label, schedule.advice, 'increases', 12);
  }

  let advice = '';
  if (needsIntrospection) {
    advice = 'This is a new task, so there is no history to quote yet. How important is it, and are you sure you can complete it within the deadline? We will record your answer and check it next time.';
  } else if (matched && personalN > 0) {
    const record = `you completed it on time ${personalOnTimeN} of ${personalN} time${personalN === 1 ? '' : 's'}`;
    const outlook = personalOnTimeN === personalN
      ? 'That makes on-time completion likely again.'
      : 'Plan with that record in mind.';
    advice = `You have done "${matchedName}" before: ${record}. ${outlook} Typical time ${formatDurationDays(typicalDays)} at ${priority} priority${datasetMatch ? ', combined with the household pattern' : ''}.`;
  } else if (matched) {
    advice = `From your history: "${matchedName}" was completed ${dataPoints} times at ${priority} priority; typical ${formatDurationDays(typicalDays)}, ${Math.round((stats.lateRate ?? 0) * 100)}% late, usually ${formatDurationDays(stats.typicalExtensionDays)} late.`;
  } else {
    advice = `Using your household ${priority}-priority pattern: typical ${formatDurationDays(typicalDays)} with ${Math.round((stats.lateRate ?? 0) * 100)}% late.`;
  }

  if (dayLoad.taskCount >= 4) {
    advice += ` There are ${dayLoad.taskCount} tasks due or scheduled that day (${formatDurationMinutes(dayLoad.minutes)}). Prioritise the important ones first`;
    advice += overloadDays > 0
      ? `, but your ${round(effectiveHours, 1)} effective hours cannot cover ${formatDurationMinutes(plannedMinutes)}. Extending by ${formatDurationDays(overloadDays)} protects the rest of your day and your health.`
      : '; no time-capacity extension is needed.';
  } else if (overloadDays > 0) {
    advice += ` With ${formatDurationMinutes(plannedMinutes)} planned against ${formatDurationMinutes(capacityMinutes)} of effective time, extend by ${formatDurationDays(overloadDays)} to keep the day realistic.`;
  } else if (!needsIntrospection && !overdueByDay) {
    advice += ' Your available time covers this task, so no extension is needed.';
  }

  if (overdueByDay) {
    advice += ' The deadline day has already passed, so the on-time chance is near zero right now. This does not contradict your past record — move the deadline to a future day to get a realistic prediction.';
  } else if (schedule.status === 'too_short' || schedule.status === 'after_deadline') {
    advice += ` ${schedule.advice}`;
  }

  const workLabel = formatDurationDays(expectedDurationDays);
  const rangeLabel = `${formatDurationDays(rangeLow)} - ${formatDurationDays(rangeHigh)}`;

  return {
    engine: {
      name: 'TaskFlow Advisor',
      version: A.version,
      trainedAt: A.trainedAt,
      dataset: A.dataset,
      models: {
        late: 'logistic_regression',
        history: 'empirical_task_priority_quantiles',
        burden: 'empirical_open_task_buckets',
        capacity: 'sleep_factor_x_working_hours',
      },
      metrics: {
        lateAuc: A.lateModel.time_split?.auc ?? A.lateModel.random_split?.auc ?? null,
        lateAccuracy: A.lateModel.time_split?.accuracy ?? A.lateModel.random_split?.accuracy ?? null,
        lateBrier: A.lateModel.time_split?.brier ?? A.lateModel.random_split?.brier ?? null,
      },
    },
    input: {
      title: input.title,
      priority,
      leadDays: leadDays == null ? null : round(leadDays, 2),
      createdAt: created.toISOString(),
      deadline: deadline?.toISOString() ?? null,
    },
    prediction: {
      needsIntrospection,
      onTimeProbability: round(onTime),
      delayProbability: round(lateP),
      riskLevel: riskLevel(lateP),
      deadlineFit,
      expectedDurationDays: round(expectedDurationDays, 2),
      expectedDurationLabel: workLabel,
      durationRangeDays: [round(rangeLow, 2), round(rangeHigh, 2)],
      durationRangeLabel: rangeLabel,
      expectedCompletionDate: isoDay(completion),
      suggestedDeadline: suggested.toISOString(),
      suggestedExtensionDays: extensionDays,
      suggestedExtensionMinutes: extensionDays * 1440,
      suggestedExtensionLabel: extensionDays > 0 ? formatDurationDays(extensionDays) : 'Keep current deadline',
      deadlineAdvice: advice,
      confidence,
      dataPointsUsed: dataPoints,
      burdenBucket,
      burdenLateRate: round(burdenRate, 3),
      capacity: {
        sleepQuality,
        sleepFactor,
        workingHours,
        effectiveHours: round(effectiveHours, 2),
        capacityMinutes,
        dueThatDay: dayLoad.taskCount,
        dueMinutes: dayLoad.minutes,
        newTaskMinutes,
        plannedMinutes,
        overloadMinutes,
        overloadDays,
      },
    },
    reasons: reasons.sort((a, b) => Math.abs(b.impactPoints) - Math.abs(a.impactPoints)),
    history: {
      matched,
      source,
      task: datasetMatch?.task ?? personalMatches[0]?.title ?? null,
      taskId: datasetMatch?.taskId ?? null,
      count: dataPoints,
      personalCount: personalN,
      personalOnTimeCount: personalOnTimeN,
      lateRate: matched ? round(stats.lateRate, 3) : null,
      typicalDays: matched ? round(typicalDays, 2) : null,
      typicalExtensionDays: matched ? round(stats.typicalExtensionDays, 2) : null,
      note: matched
        ? `${dataPoints} similar completion${dataPoints === 1 ? '' : 's'} at ${priority} priority${personalN > 0 ? `; ${personalOnTimeN} of ${personalN} of your own completions on time` : ''}.`
        : 'No matching history yet.',
    },
    schedule,
    workload: {
      ...context.workload,
      teamOpenTasks: context.workload.teamOpenTasks ?? 0,
      teamOverdue: context.workload.teamOverdue ?? 0,
      teamDueSoon: context.workload.teamDueSoon ?? 0,
    },
    daily,
    dayLoad,
  };
}

export const MODEL_VERSION = A.version;
export const MODEL_METRICS = A.lateModel.time_split ?? A.lateModel.random_split ?? {};
export const INSIGHTS = A.insights;
