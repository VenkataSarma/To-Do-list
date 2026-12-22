import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import {
  AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, Clock, HeartPulse,
  History, RefreshCw, Sparkles, TrendingUp, Users,
} from 'lucide-react';
import { api } from '../api/client';
import type { AtRiskResponse, AtRiskTask } from '../types';
import { useToast } from '../context/ToastContext';

const riskStyles: Record<string, string> = {
  low: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300',
  medium: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300',
  high: 'border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-300',
  critical: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300',
};

const deadlineFitLabels: Record<string, string> = {
  none: 'No deadline',
  overdue: 'Overdue',
  tight: 'Tight',
  matched: 'Close',
  comfortable: 'Comfortable',
};

const riskBars: Record<string, string> = {
  low: 'bg-emerald-500',
  medium: 'bg-amber-500',
  high: 'bg-orange-500',
  critical: 'bg-red-500',
};

type Scope = 'all' | 'personal' | 'team';

function formatMinutes(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  if (m === 0) return 'no';
  if (m < 60) return `${m} min`;
  if (m < 1440) {
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem ? `${h} h ${rem} min` : `${h} h`;
  }
  const d = m / 1440;
  return d < 10 ? `${d.toFixed(1)} days` : `${Math.round(d)} days`;
}

export function InsightsPage() {
  const [data, setData] = useState<AtRiskResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<Scope>('all');
  const [minProbability, setMinProbability] = useState(0.3);
  const { show } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.intelligence.atRisk({ scope, minProbability, limit: 50 }));
    } catch (e: any) {
      show(e.message || 'Failed to load advisor insights', 'error');
    } finally {
      setLoading(false);
    }
  }, [scope, minProbability, show]);

  useEffect(() => { load(); }, [load]);

  const tasks = data?.tasks ?? [];
  const avgRisk = tasks.length ? tasks.reduce((sum, t) => sum + t.prediction.delayProbability, 0) / tasks.length : 0;
  const criticalCount = tasks.filter(t => t.prediction.riskLevel === 'critical' || t.prediction.riskLevel === 'high').length;
  const timeConstrained = tasks.filter(t => t.prediction.capacity.overloadDays > 0).length;
  const totalExtension = tasks.reduce((sum, t) => sum + t.prediction.suggestedExtensionMinutes, 0);
  const ds = data?.model.dataset;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold"><Sparkles className="h-6 w-6 text-indigo-600" /> Intelligence</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Deadline risk from your own completion history, priority, daily overload and today’s sleep/hours check-in.
          </p>
        </div>
        <button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {data?.model.metrics && ds && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-indigo-600" /> Model card</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              v{data.model.version} · {ds.usedRows.toLocaleString()} of {ds.rows.toLocaleString()} rows · {ds.dateRange.start} to {ds.dateRange.end}
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <Metric label="Late ROC-AUC" value={(data.model.metrics.lateAuc ?? 0).toFixed(3)} hint="held-out time split" />
            <Metric label="Accuracy" value={`${((data.model.metrics.lateAccuracy ?? 0) * 100).toFixed(1)}%`} hint="late vs on-time" />
            <Metric label="Brier score" value={(data.model.metrics.lateBrier ?? 0).toFixed(3)} hint="lower is better calibrated" />
            <Metric label="Household tasks" value={String(ds.taskTypes)} hint={`${Math.round(ds.lateRate * 100)}% finished late`} />
          </div>
          <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
            The dataset contains real priority labels, so the engine uses each task × priority completion curve instead of a fixed priority multiplier. Open-task burden is learned too: 0–2 open tasks were 22% late; 11+ were 72% late. Sleep and working hours come from your daily check-in and are applied as transparent capacity rules.
          </p>
          {data.daily && (
            <p className="mt-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
              Today: {data.daily.sleepQuality} sleep, {data.daily.workingHours}h work.
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(['all', 'personal', 'team'] as Scope[]).map(s => (
          <button
            key={s}
            onClick={() => setScope(s)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${scope === s ? 'bg-indigo-600 text-white' : 'border border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}
          >
            {s === 'all' ? 'All tasks' : s === 'personal' ? 'Personal' : 'Team'}
          </button>
        ))}
        <select
          value={minProbability}
          onChange={e => setMinProbability(Number(e.target.value))}
          className="ml-auto rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          <option value={0.2}>Risk ≥ 20%</option>
          <option value={0.3}>Risk ≥ 30%</option>
          <option value={0.5}>Risk ≥ 50%</option>
          <option value={0.65}>Risk ≥ 65%</option>
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Summary label="Evaluated" value={data?.evaluated ?? 0} hint="open tasks with deadlines" />
        <Summary label="At risk" value={tasks.length} hint={`≥ ${Math.round(minProbability * 100)}% delay probability`} />
        <Summary label="High / critical" value={criticalCount} hint="need attention first" tone="danger" />
        <Summary label="Avg delay risk" value={`${Math.round(avgRisk * 100)}%`} hint={`${timeConstrained} time constrained · ${formatMinutes(totalExtension)} extension`} tone="warning" />
      </div>

      {loading && !data ? (
        <div className="text-sm text-slate-500">Checking history, daily load and capacity...</div>
      ) : tasks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center dark:border-slate-700">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
          <p className="mt-2 font-medium">No tasks above this risk threshold</p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {data?.evaluated ? `${data.evaluated} open task(s) with deadlines were evaluated.` : 'Create tasks with deadlines to see predictions here.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4">
          {tasks.map(item => <RiskCard key={item.task.id} item={item} />)}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
      <div className="text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-0.5 text-base font-semibold">{value}</div>
      <div className="text-[11px] text-slate-400">{hint}</div>
    </div>
  );
}

function Summary({ label, value, hint, tone }: { label: string; value: string | number; hint: string; tone?: 'danger' | 'warning' }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone === 'danger' ? 'text-red-600 dark:text-red-400' : tone === 'warning' ? 'text-orange-600 dark:text-orange-400' : ''}`}>{value}</div>
      <div className="mt-0.5 text-[11px] text-slate-400">{hint}</div>
    </div>
  );
}

function RiskCard({ item }: { item: AtRiskTask }) {
  const { task, prediction } = item;
  const pct = Math.round(prediction.delayProbability * 100);
  const onTime = Math.round(prediction.onTimeProbability * 100);
  const c = prediction.capacity;
  const day = item.dayLoad;
  const reasons = item.reasons.slice(0, 3);
  const taskLink = task.teamId ? '/team-tasks' : '/';

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold">{task.title}</h3>
            <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${riskStyles[prediction.riskLevel] ?? riskStyles.medium}`}>{pct}% delay risk</span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">{task.priority}</span>
            {task.team ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-300">
                <Users className="h-3 w-3" /> {task.team.name}
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">Personal</span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {task.user && task.team ? `By ${task.user.name || task.user.email} · ` : ''}
            {task.deadline ? `Deadline ${format(parseISO(task.deadline), 'MMM d, yyyy h:mm a')}` : 'No deadline'}
            {task.progress > 0 ? ` · ${task.progress}% done` : ''}
          </div>
        </div>
        <Link to={taskLink} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
          Open tasks <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div className={`h-full ${riskBars[prediction.riskLevel] ?? riskBars.medium}`} style={{ width: `${Math.max(3, pct)}%` }} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <div>
          <div className="text-slate-500 dark:text-slate-400">On-time chance</div>
          <div className="mt-0.5 text-base font-semibold">{onTime}%</div>
          <div className="text-[11px] text-slate-400">{deadlineFitLabels[prediction.deadlineFit] ?? prediction.deadlineFit}</div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">Expected work</div>
          <div className="mt-0.5 inline-flex items-center gap-1 text-base font-semibold"><Clock className="h-3.5 w-3.5" /> {prediction.expectedDurationLabel}</div>
          <div className="text-[11px] text-slate-400">{prediction.durationRangeLabel} range</div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">Suggested deadline</div>
          <div className="mt-0.5 inline-flex items-center gap-1 text-base font-semibold">
            <CalendarClock className="h-3.5 w-3.5" />
            {prediction.suggestedDeadline ? format(parseISO(prediction.suggestedDeadline), 'MMM d, h:mm a') : '—'}
          </div>
          <div className="text-[11px] text-slate-400">{prediction.suggestedExtensionMinutes > 0 ? `+${prediction.suggestedExtensionLabel}` : 'keep current'}</div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">Confidence</div>
          <div className="mt-0.5 text-base font-semibold capitalize">{prediction.confidence}</div>
          <div className="text-[11px] text-slate-400">{prediction.dataPointsUsed.toLocaleString()} data points</div>
        </div>
      </div>

      <div className={`mt-3 rounded-lg border px-3 py-2 ${c.overloadDays > 0 ? 'border-orange-200 bg-orange-50/60 dark:border-orange-900 dark:bg-orange-950/20' : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200"><HeartPulse className="h-3.5 w-3.5" /> {day.date}: {c.dueThatDay} task(s), {formatMinutes(c.dueMinutes)} due + {formatMinutes(c.newTaskMinutes)} new</span>
          <span className="font-medium">{formatMinutes(c.plannedMinutes)} planned / {formatMinutes(c.capacityMinutes)} effective ({c.sleepQuality}, x{c.sleepFactor})</span>
        </div>
        {day.titles.length > 0 && <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Also that day: {day.titles.join(', ')}</p>}
        {c.overloadDays > 0 && (
          <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-orange-700 dark:text-orange-300">
            <AlertTriangle className="h-3.5 w-3.5" /> {formatMinutes(c.overloadMinutes)} over capacity — extend by {c.overloadDays} day{c.overloadDays === 1 ? '' : 's'}.
          </p>
        )}
      </div>

      <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">{prediction.deadlineAdvice}</p>

      {item.history.matched && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-300">
          <span className="inline-flex items-center gap-1 font-medium"><History className="h-3 w-3" /> {item.history.task}</span>
          <span>{item.history.count} completions · {item.history.typicalDays ?? '—'}d typical</span>
          {item.history.personalCount > 0 && (
            <span className="inline-flex items-center gap-1 font-medium">
              <CheckCircle2 className="h-3 w-3" />
              {item.history.personalOnTimeCount}/{item.history.personalCount} on time
            </span>
          )}
          {item.history.lateRate != null && <span>{Math.round(item.history.lateRate * 100)}% late</span>}
          {item.history.typicalExtensionDays != null && item.history.typicalExtensionDays > 0 && <span>usually +{item.history.typicalExtensionDays}d</span>}
          <span>open-task bucket: {prediction.burdenBucket} ({Math.round(prediction.burdenLateRate * 100)}% late)</span>
        </div>
      )}

      {reasons.length > 0 && (
        <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {reasons.map(r => (
            <li key={r.code} className="flex items-start gap-2 text-xs">
              {r.direction === 'increases'
                ? <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-500" />
                : r.direction === 'neutral'
                  ? <History className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  : <TrendingUp className="mt-0.5 h-3.5 w-3.5 shrink-0 rotate-180 text-emerald-600" />}
              <span className="text-slate-600 dark:text-slate-300"><span className="font-medium text-slate-800 dark:text-slate-100">{r.title}.</span> {r.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
