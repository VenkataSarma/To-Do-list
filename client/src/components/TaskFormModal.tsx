import { useEffect, useState } from 'react';
import {
  X, Sparkles, Loader2, TrendingUp, TrendingDown, CalendarClock,
  Gauge, History, AlertTriangle, HeartPulse, Check, HelpCircle, Search, Plus,
} from 'lucide-react';
import type {
  Category, DayLoad, Priority, Recommendation, RecommendationReason,
  Status, Task, TaskSuggestion, TaskTracking, Team,
} from '../types';
import { api } from '../api/client';

interface Props {
  open: boolean;
  onClose: () => void;
  onSave: (data: any) => Promise<void>;
  initial?: Task | null;
  categories: Category[];
  teams?: Team[];
  defaultTeamId?: number | null;
  initialSchedule?: { scheduledDate?: string; startTime?: string; endTime?: string };
}

const priorities: Priority[] = ['Low', 'Medium', 'High', 'Critical'];
const statuses: Status[] = ['Pending', 'In Progress', 'Completed', 'Skipped'];

function toLocalInput(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function toDateInput(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function formatScheduleTime(iso?: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function formatScheduleDateTime(iso?: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function formatMinutes(totalMinutes: number) {
  const m = Math.max(0, Math.round(totalMinutes));
  if (m < 60) return `${m} min`;
  if (m < 1440) {
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem ? `${h} h ${rem} min` : `${h} h`;
  }
  const d = m / 1440;
  return d < 10 ? `${d.toFixed(1)} days` : `${Math.round(d)} days`;
}

function normalizeSuggestionText(value: string) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function suggestionRank(title: string, query: string) {
  const text = normalizeSuggestionText(title);
  const q = normalizeSuggestionText(query);
  if (!q) return 1;
  if (text === q) return 1000;
  if (text.startsWith(q)) return 900 - Math.min(text.length - q.length, 60);

  const words = text.split(' ').filter(Boolean);
  const wordIndex = words.findIndex((word) => word.startsWith(q));
  if (wordIndex >= 0) return 860 - wordIndex * 5;
  if (text.includes(q)) return 760 - text.indexOf(q);

  const flatText = text.replace(/\s/g, '');
  const flatQuery = q.replace(/\s/g, '');
  let cursor = 0;
  for (const char of flatText) {
    if (char === flatQuery[cursor]) cursor += 1;
    if (cursor === flatQuery.length) return 620;
  }
  return 0;
}

function highlightMatch(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const index = text.toLowerCase().indexOf(q.toLowerCase());
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="rounded bg-amber-200 px-0.5 text-inherit dark:bg-amber-500/40">{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  );
}

export function TaskFormModal({ open, onClose, onSave, initial, categories, teams = [], defaultTeamId = null, initialSchedule }: Props) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [teamId, setTeamId] = useState<number | ''>('');
  const [categoryId, setCategoryId] = useState<number | ''>('');
  const [priority, setPriority] = useState<Priority>('Medium');
  const [status, setStatus] = useState<Status>('Pending');
  const [startDate, setStartDate] = useState('');
  const [scheduledDate, setScheduledDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [estimatedDuration, setEstimatedDuration] = useState<number | ''>('');
  const [deadline, setDeadline] = useState('');
  const [progress, setProgress] = useState(0);
  const [willComplete, setWillComplete] = useState<boolean | null>(null);
  const [suggestions, setSuggestions] = useState<TaskSuggestion[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [tracking, setTracking] = useState<TaskTracking | null>(null);
  const [recommendationAccepted, setRecommendationAccepted] = useState(false);
  const [insight, setInsight] = useState<Recommendation | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightError, setInsightError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setShowSuggestions(false);
    setActiveSuggestionIndex(-1);
    setRecommendationAccepted(false);
    setWillComplete(initial?.willCompleteByDeadline ?? null);
    if (initial) {
      setTitle(initial.title); setDescription(initial.description || '');
      setTeamId(initial.teamId ?? '');
      setCategoryId(initial.categoryId ?? '');
      setPriority(initial.priority); setStatus(initial.status);
      setStartDate(toLocalInput(initial.startDate));
      setScheduledDate(toDateInput(initial.scheduledDate));
      setStartTime(initial.startTime || '');
      setEndTime(initial.endTime || '');
      setEstimatedDuration(initial.estimatedDuration ?? '');
      setDeadline(toLocalInput(initial.deadline));
      setProgress(initial.progress ?? 0);
    } else {
      setTitle(''); setDescription(''); setTeamId(defaultTeamId ?? ''); setCategoryId(''); setPriority('Medium'); setStatus('Pending');
      setStartDate(''); setScheduledDate(initialSchedule?.scheduledDate || ''); setStartTime(initialSchedule?.startTime || ''); setEndTime(initialSchedule?.endTime || '');
      setEstimatedDuration(''); setDeadline(''); setProgress(0);
    }
  }, [open, initial, initialSchedule, defaultTeamId]);

  useEffect(() => {
    if (!open || !initial) { setTracking(null); return; }
    let cancelled = false;
    api.tasks.tracking(initial.id)
      .then((data) => { if (!cancelled) setTracking(data); })
      .catch(() => { if (!cancelled) setTracking(null); });
    return () => { cancelled = true; };
  }, [open, initial]);

  // Load every accessible saved title plus the household catalog once, then
  // filter locally so suggestions appear on the same keystroke.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSuggestionsLoading(true);
    api.tasks
      .suggestions()
      .then((items) => { if (!cancelled) setSuggestions(items); })
      .catch(() => { if (!cancelled) setSuggestions([]); })
      .finally(() => { if (!cancelled) setSuggestionsLoading(false); });
    return () => { cancelled = true; };
  }, [open]);

  // Debounced advisor preview. The introspection answer is part of the prediction.
  useEffect(() => {
    if (!open) return;
    const trimmed = title.trim();
    if (status === 'Skipped' || !trimmed) {
      setInsight(null);
      setInsightError('');
      setInsightLoading(false);
      return;
    }
    let cancelled = false;
    setInsightLoading(true);
    setInsightError('');
    const timer = window.setTimeout(() => {
      const categoryName = categories.find(c => c.id === categoryId)?.name ?? null;
      const teamName = teams.find(t => t.id === teamId)?.name ?? null;
      api.intelligence
        .recommend({
          title: trimmed,
          description: description.trim() || null,
          priority,
          status,
          categoryId: categoryId === '' ? null : Number(categoryId),
          categoryName,
          createdAt: initial?.createdAt ?? new Date().toISOString(),
          deadline: deadline ? new Date(deadline).toISOString() : null,
          scheduledDate: scheduledDate
            ? new Date(`${scheduledDate}T${startTime || '12:00'}:00`).toISOString()
            : null,
          startTime: startTime || null,
          endTime: endTime || null,
          estimatedDuration: estimatedDuration === '' ? null : Number(estimatedDuration),
          progress: status === 'Completed' ? 100 : progress,
          teamId: teamId === '' ? null : Number(teamId),
          teamName,
          taskId: initial?.id ?? null,
          trackRecommendation: Boolean(initial),
          isFirstTask: !initial,
          willCompleteByDeadline: willComplete,
        })
        .then(r => { if (!cancelled) setInsight(r); })
        .catch((e: any) => { if (!cancelled) { setInsight(null); setInsightError(e?.message || 'Advisor unavailable'); } })
        .finally(() => { if (!cancelled) setInsightLoading(false); });
    }, 550);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [
    open, title, description, priority, status, categoryId, deadline, scheduledDate,
    startTime, endTime, estimatedDuration, progress, teamId, willComplete,
    initial?.id, initial?.createdAt, categories, teams,
  ]);

  if (!open) return null;

  const visibleSuggestions = suggestions
    .map((suggestion) => ({ suggestion, rank: suggestionRank(suggestion.title, title) }))
    .filter((item) => item.rank > 0)
    .sort((a, b) =>
      b.rank - a.rank
      || Number(b.suggestion.source === 'saved') - Number(a.suggestion.source === 'saved')
      || b.suggestion.usageCount - a.suggestion.usageCount
      || a.suggestion.title.localeCompare(b.suggestion.title))
    .slice(0, 8)
    .map((item) => item.suggestion);

  const applySuggestion = (suggestion: TaskSuggestion) => {
    setTitle(suggestion.title);
    setShowSuggestions(false);
    setActiveSuggestionIndex(-1);
  };

  const handleTitleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showSuggestions || visibleSuggestions.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveSuggestionIndex((index) => (index + 1) % visibleSuggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveSuggestionIndex((index) => index <= 0 ? visibleSuggestions.length - 1 : index - 1);
    } else if (event.key === 'Enter' && activeSuggestionIndex >= 0) {
      event.preventDefault();
      applySuggestion(visibleSuggestions[activeSuggestionIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setShowSuggestions(false);
      setActiveSuggestionIndex(-1);
    }
  };

  const isTeamTask = teamId !== '';
  const isNewTaskFlow = !initial && Boolean(insight?.prediction.needsIntrospection);

  const applySuggestedDeadline = () => {
    const suggested = insight?.prediction.suggestedDeadline;
    if (!suggested) return;
    setDeadline(toLocalInput(suggested));
    setRecommendationAccepted(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) { setError('Title is required'); return; }
    if (isNewTaskFlow && willComplete == null) {
      setError('Please answer whether you can finish this new task by its deadline.');
      return;
    }
    setSaving(true); setError('');
    try {
      // Make the title available to this form immediately; a fresh modal will
      // also load it from the database.
      const key = normalizeSuggestionText(trimmedTitle);
      setSuggestions((previous) => {
        const existingIndex = previous.findIndex((item) => normalizeSuggestionText(item.title) === key);
        if (existingIndex < 0) {
          return [{ title: trimmedTitle, source: 'saved', sourceLabel: 'Saved task', usageCount: 1, taskId: null }, ...previous];
        }
        return previous.map((item, index) => index === existingIndex
          ? {
            ...item,
            source: 'saved',
            usageCount: item.usageCount + 1,
            sourceLabel: item.source === 'catalog'
              ? 'Household catalog · Saved task'
              : `${item.usageCount + 1} saved tasks`,
          }
          : item);
      });

      const scheduledISO = scheduledDate ? new Date(`${scheduledDate}T12:00:00`).toISOString() : null;
      await onSave({
        title: trimmedTitle,
        description: description.trim() || null,
        teamId: teamId === '' ? null : Number(teamId),
        categoryId: (teamId === '' && categoryId !== '') ? Number(categoryId) : null,
        priority, status,
        startDate: startDate ? new Date(startDate).toISOString() : null,
        scheduledDate: scheduledISO,
        startTime: startTime || null,
        endTime: endTime || null,
        estimatedDuration: estimatedDuration === '' ? null : Number(estimatedDuration),
        deadline: deadline ? new Date(deadline).toISOString() : null,
        recommendationAccepted,
        progress: status === 'Completed' ? 100 : status === 'Skipped' ? 0 : progress,
        isFirstTask: isNewTaskFlow,
        willCompleteByDeadline: isNewTaskFlow ? willComplete : null,
      });
      onClose();
    } catch (err: any) { setError(err.message || 'Failed to save'); }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90vh] overflow-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">{initial ? 'Edit Task' : 'Create Task'}</h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-5 w-5" /></button>
        </div>
        <form onSubmit={submit} className="space-y-4">
          {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{error}</div>}
          <div className="relative">
            <label className="block text-sm font-medium mb-1">Title *</label>
            <input
              value={title}
              onChange={(e) => { setTitle(e.target.value); setShowSuggestions(true); setActiveSuggestionIndex(-1); }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => { setShowSuggestions(false); setActiveSuggestionIndex(-1); }}
              onKeyDown={handleTitleKeyDown}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showSuggestions}
              aria-controls="task-title-suggestions"
              aria-activedescendant={activeSuggestionIndex >= 0 ? `task-suggestion-${activeSuggestionIndex}` : undefined}
              autoComplete="off"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              placeholder="Task title (try “La”)"
            />
            {showSuggestions && (
              <div
                id="task-title-suggestions"
                role="listbox"
                className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900"
              >
                {suggestionsLoading && visibleSuggestions.length === 0 && (
                  <div className="flex items-center gap-2 px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading saved tasks...
                  </div>
                )}
                {visibleSuggestions.map((suggestion, index) => (
                  <button
                    key={`${suggestion.source}-${suggestion.taskId ?? suggestion.title}`}
                    id={`task-suggestion-${index}`}
                    type="button"
                    role="option"
                    aria-selected={index === activeSuggestionIndex}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveSuggestionIndex(index)}
                    onClick={() => applySuggestion(suggestion)}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${index === activeSuggestionIndex ? 'bg-indigo-50 dark:bg-indigo-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                  >
                    <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="truncate text-slate-800 dark:text-slate-100">{highlightMatch(suggestion.title, title)}</span>
                    <span className="ml-auto shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      {suggestion.sourceLabel}
                    </span>
                  </button>
                ))}
                {!suggestionsLoading && visibleSuggestions.length === 0 && (
                  <div className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">No saved or household match yet.</div>
                )}
                {title.trim() && !visibleSuggestions.some((item) => normalizeSuggestionText(item.title) === normalizeSuggestionText(title)) && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowSuggestions(false)}
                    className="flex w-full items-center gap-2 border-t border-slate-100 px-3 py-2 text-left text-sm text-indigo-700 hover:bg-indigo-50 dark:border-slate-800 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">Use <span className="font-medium">“{title.trim()}”</span> as a new task</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Description</label>
            <textarea value={description} onChange={e=>setDescription(e.target.value)} rows={3} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" placeholder="Optional details" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {teams.length > 0 && (
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium mb-1">Task type</label>
                <select value={teamId} onChange={e=>setTeamId(e.target.value ? Number(e.target.value) : '')} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                  <option value="">Personal task (only you)</option>
                  {teams.map(t => <option key={t.id} value={t.id}>Team task - {t.name}</option>)}
                </select>
                {isTeamTask && <p className="mt-1 text-xs text-slate-500">Team tasks are visible to all members of the selected team.</p>}
              </div>
            )}
            {!isTeamTask && (
              <div>
                <label className="block text-sm font-medium mb-1">Category</label>
                <select value={categoryId} onChange={e=>setCategoryId(e.target.value ? Number(e.target.value) : '')} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                  <option value="">None</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="block text-sm font-medium mb-1">Priority</label>
              <select value={priority} onChange={e=>setPriority(e.target.value as Priority)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                {priorities.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Status</label>
              <select value={status} onChange={e=>setStatus(e.target.value as Status)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                {statuses.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Progress ({status === 'Completed' ? 100 : status === 'Skipped' ? 0 : progress}%)</label>
              <input type="range" min={0} max={100} value={status === 'Completed' ? 100 : status === 'Skipped' ? 0 : progress} disabled={status==='Completed' || status==='Skipped'} onChange={e=>setProgress(Number(e.target.value))} className="w-full" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Scheduled date</label>
              <input type="date" value={scheduledDate} onChange={e=>setScheduledDate(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Estimated duration (minutes)</label>
              <input type="number" min={0} value={estimatedDuration} onChange={e=>setEstimatedDuration(e.target.value === '' ? '' : Number(e.target.value))} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" placeholder="Optional" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Start time</label>
              <input type="time" value={startTime} onChange={e=>setStartTime(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">End time</label>
              <input type="time" value={endTime} onChange={e=>setEndTime(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Start date (legacy)</label>
              <input type="datetime-local" value={startDate} onChange={e=>setStartDate(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Deadline</label>
              <input type="datetime-local" value={deadline} onChange={e=>setDeadline(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            </div>
          </div>

          <InsightPanel
            insight={insight}
            loading={insightLoading}
            error={insightError}
            hasTitle={Boolean(title.trim())}
            currentDeadline={deadline}
            currentPriority={priority}
            isNewTask={isNewTaskFlow}
            willComplete={willComplete}
            onConfidence={setWillComplete}
            onSetPriority={setPriority}
            onApplyDeadline={applySuggestedDeadline}
            tracking={tracking}
          />

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">Cancel</button>
            <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60">{saving ? 'Saving...' : 'Save Task'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

const riskStyles: Record<string, { badge: string; bar: string; label: string }> = {
  low: { badge: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300', bar: 'bg-emerald-500', label: 'Likely on time' },
  medium: { badge: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300', bar: 'bg-amber-500', label: 'Some risk' },
  high: { badge: 'border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-300', bar: 'bg-orange-500', label: 'Likely to slip' },
  critical: { badge: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300', bar: 'bg-red-500', label: 'Very likely to slip' },
};

const deadlineFitLabels: Record<string, string> = {
  none: 'No deadline',
  overdue: 'Overdue',
  tight: 'Tight',
  matched: 'Close',
  comfortable: 'Comfortable',
};

const scheduleStyles: Record<string, string> = {
  none: 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
  incomplete: 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
  past: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300',
  after_deadline: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300',
  too_short: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300',
  fits: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300',
  generous: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300',
};

interface InsightPanelProps {
  insight: Recommendation | null;
  loading: boolean;
  error: string;
  hasTitle: boolean;
  currentDeadline: string;
  currentPriority: Priority;
  isNewTask: boolean;
  willComplete: boolean | null;
  onConfidence: (value: boolean) => void;
  onSetPriority: (value: Priority) => void;
  onApplyDeadline: () => void;
  tracking: TaskTracking | null;
}

function InsightPanel(props: InsightPanelProps) {
  const { insight, loading, error, hasTitle, currentDeadline, currentPriority, isNewTask, willComplete, onConfidence, onSetPriority, onApplyDeadline, tracking } = props;

  if (!hasTitle) {
    return (
      <div className="rounded-xl border border-dashed border-indigo-200 bg-indigo-50/50 px-4 py-3 text-sm text-indigo-700 dark:border-indigo-900 dark:bg-indigo-950/20 dark:text-indigo-300">
        <div className="flex items-center gap-2 font-medium"><Sparkles className="h-4 w-4" /> TaskFlow advisor</div>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Start typing a task title. For a new task we ask two short questions first; for a familiar task we quote your real history, today’s load and your check-in.</p>
      </div>
    );
  }

  if (loading && !insight) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/50 px-4 py-3 text-sm text-indigo-700 dark:border-indigo-900 dark:bg-indigo-950/20 dark:text-indigo-300">
        <Loader2 className="h-4 w-4 animate-spin" /> Checking your history, today’s task list and capacity...
      </div>
    );
  }

  if (error && !insight) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
        Advisor is unavailable right now ({error}). You can still save the task normally.
      </div>
    );
  }

  if (!insight) return null;

  if (isNewTask) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900 dark:bg-amber-950/20">
        <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
          <HelpCircle className="h-4 w-4" /> First time seeing this task
        </div>
        <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
          There is no history for this concept, so we will not guess a completion time yet. Answer these two questions; next time you enter the same kind of task, we check what actually happened.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">1. How important is it?</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {priorities.map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onSetPriority(p)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${currentPriority === p ? 'border-amber-600 bg-amber-600 text-white' : 'border-amber-300 bg-white text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200'}`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">2. Can you finish by the deadline?</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <button type="button" onClick={() => onConfidence(true)} className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${willComplete === true ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-200'}`}>
                <Check className="h-3 w-3" /> Yes, I’m sure
              </button>
              <button type="button" onClick={() => onConfidence(false)} className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${willComplete === false ? 'border-red-600 bg-red-600 text-white' : 'border-red-300 bg-white text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-200'}`}>
                Not sure
              </button>
            </div>
          </div>
        </div>
        <p className="mt-3 text-[11px] text-amber-800 dark:text-amber-300">
          {willComplete == null
            ? 'Choose an answer to save this as your first observation.'
            : willComplete
              ? 'Saved as your first observation. We will compare this with your actual completion date.'
              : 'Noted. We will still check the real outcome and may recommend a safer deadline next time.'}
        </p>
        <DailyRealityCard insight={insight} />
      </div>
    );
  }

  const p = insight.prediction;
  const style = riskStyles[p.riskLevel] ?? riskStyles.medium;
  const onTime = Math.round(p.onTimeProbability * 100);
  const hasDeadline = Boolean(currentDeadline);
  const alreadyApplied = p.suggestedDeadline ? currentDeadline === toLocalInput(p.suggestedDeadline) : false;
  const topReasons = insight.reasons.slice(0, 3);
  const schedule = insight.schedule;
  const scheduleStyle = scheduleStyles[schedule.status] ?? scheduleStyles.none;
  const history = insight.history;

  return (
    <div className="rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50/80 to-white p-4 dark:border-indigo-900 dark:from-indigo-950/30 dark:to-slate-900">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-indigo-900 dark:text-indigo-200">
          <Sparkles className="h-4 w-4" /> Smart advisor
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />}
        </div>
        <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${hasDeadline ? style.badge : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
          {hasDeadline ? style.label : 'No deadline yet'}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400"><Gauge className="h-3.5 w-3.5" /> On-time probability</div>
          {hasDeadline ? (
            <>
              <div className="mt-1 text-2xl font-semibold">{onTime}%</div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div className={`h-full ${style.bar}`} style={{ width: `${Math.max(3, onTime)}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{Math.round(p.delayProbability * 100)}% chance of finishing late</div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Deadline fit: <span className="font-medium">{deadlineFitLabels[p.deadlineFit]}</span></div>
            </>
          ) : (
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Add a deadline to see the on-time probability.</div>
          )}
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400"><CalendarClock className="h-3.5 w-3.5" /> {hasDeadline ? 'Suggested deadline' : 'Suggested finish'}</div>
          <div className="mt-1 text-2xl font-semibold">
            {hasDeadline
              ? p.suggestedExtensionMinutes > 0 ? p.suggestedExtensionLabel : 'Deadline OK'
              : p.suggestedDeadline
                ? new Date(p.suggestedDeadline).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {p.suggestedDeadline
              ? new Date(p.suggestedDeadline).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
              : 'No deadline set'}
          </div>
        </div>
      </div>

      <DailyRealityCard insight={insight} />

      {tracking && (tracking.postponementCount > 0 || tracking.recommendationEvents.length > 0) && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">Recommendation feedback</div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Deadline moves</div>
              <div className="font-semibold">{tracking.postponementCount}</div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Total postponed</div>
              <div className="font-semibold">{Math.round(tracking.postponedDays * 10) / 10}d</div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Advice shown</div>
              <div className="font-semibold">{tracking.recommendationEvents.length}</div>
            </div>
          </div>
          {tracking.recommendationEvents[0] && (
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              Latest: {tracking.recommendationEvents[0].action.replace(/_/g, ' ').toLowerCase()}
              {tracking.recommendationEvents[0].outcome ? ` · ${tracking.recommendationEvents[0].outcome.replace(/_/g, ' ').toLowerCase()}` : ''}
            </p>
          )}
        </div>
      )}

      {history.matched && (
        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/20">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
            <History className="h-3.5 w-3.5" /> Your real history: {history.task}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div><div className="text-[11px] text-emerald-700 dark:text-emerald-300">Completions</div><div className="text-sm font-semibold">{history.count}</div></div>
            <div><div className="text-[11px] text-emerald-700 dark:text-emerald-300">Typical time</div><div className="text-sm font-semibold">{history.typicalDays ?? '—'}d</div></div>
            <div><div className="text-[11px] text-emerald-700 dark:text-emerald-300">Late rate</div><div className="text-sm font-semibold">{history.lateRate == null ? '—' : `${Math.round(history.lateRate * 100)}%`}</div></div>
            <div><div className="text-[11px] text-emerald-700 dark:text-emerald-300">Usual extension</div><div className="text-sm font-semibold">{history.typicalExtensionDays == null ? '—' : `+${history.typicalExtensionDays}d`}</div></div>
          </div>
          {history.personalCount > 0 && (
            <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-200">
              <Check className="h-3.5 w-3.5" />
              Your own record: {history.personalOnTimeCount} of {history.personalCount} completed on time
            </p>
          )}
          <p className="mt-2 text-[11px] text-emerald-800 dark:text-emerald-300">{history.note}</p>
        </div>
      )}

      <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"><CalendarClock className="h-3.5 w-3.5" /> Scheduled time check</div>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${scheduleStyle}`}>{schedule.label}</span>
        </div>
        {schedule.scheduledStart && (
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {formatScheduleDateTime(schedule.scheduledStart)}
            {schedule.scheduledEnd ? ` – ${formatScheduleTime(schedule.scheduledEnd)}` : ''}
            {schedule.scheduledMinutes != null ? ` · ${formatMinutes(schedule.scheduledMinutes)} block` : ''}
            {schedule.expectedMinutes ? ` · needs ${formatMinutes(schedule.expectedMinutes)}` : ''}
          </div>
        )}
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{schedule.advice}</p>
      </div>

      <p className="mt-3 text-xs text-slate-700 dark:text-slate-300">{p.deadlineAdvice}</p>

      {topReasons.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {topReasons.map(r => <ReasonRow key={r.code} reason={r} />)}
        </ul>
      )}

      {p.suggestedExtensionMinutes > 0 && p.suggestedDeadline && (
        <button
          type="button"
          onClick={onApplyDeadline}
          disabled={alreadyApplied}
          className="mt-3 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {alreadyApplied ? 'Suggested deadline applied' : `Use suggested deadline (+${p.suggestedExtensionLabel})`}
        </button>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
        <span>Advisor v{insight.engine.version} · {insight.engine.dataset.usedRows.toLocaleString()} household tasks</span>
        <span>Late AUC {insight.engine.metrics.lateAuc?.toFixed(3) ?? '—'}</span>
        <span>Brier {insight.engine.metrics.lateBrier?.toFixed(3) ?? '—'}</span>
        <span>Confidence: {p.confidence}</span>
        <span>Burden bucket: {p.burdenBucket} ({Math.round(p.burdenLateRate * 100)}% late historically)</span>
      </div>
    </div>
  );
}

function DailyRealityCard({ insight }: { insight: Recommendation }) {
  const p = insight.prediction;
  const c = p.capacity;
  const day: DayLoad = insight.dayLoad;
  const over = c.overloadMinutes > 0;
  return (
    <div className={`mt-3 rounded-lg border p-3 ${over ? 'border-orange-200 bg-orange-50/70 dark:border-orange-900 dark:bg-orange-950/20' : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <HeartPulse className="h-3.5 w-3.5" /> Daily reality check · {day.date}
        </div>
        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${over ? 'border-orange-300 bg-white text-orange-700 dark:bg-slate-900 dark:text-orange-300' : 'border-emerald-300 bg-white text-emerald-700 dark:bg-slate-900 dark:text-emerald-300'}`}>
          {over ? `${formatMinutes(c.overloadMinutes)} over capacity` : `${formatMinutes(Math.max(0, c.capacityMinutes - c.plannedMinutes))} spare`}
        </span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
        <div><div className="text-slate-500 dark:text-slate-400">Sleep</div><div className="font-semibold capitalize">{c.sleepQuality} · x{c.sleepFactor}</div></div>
        <div><div className="text-slate-500 dark:text-slate-400">Working hours</div><div className="font-semibold">{c.workingHours}h → {c.effectiveHours}h effective</div></div>
        <div><div className="text-slate-500 dark:text-slate-400">Tasks that day</div><div className="font-semibold">{c.dueThatDay} · {formatMinutes(c.dueMinutes)}</div></div>
        <div><div className="text-slate-500 dark:text-slate-400">With this task</div><div className="font-semibold">{formatMinutes(c.plannedMinutes)} / {formatMinutes(c.capacityMinutes)}</div></div>
      </div>
      {day.titles.length > 0 && (
        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Also due: {day.titles.join(', ')}</p>
      )}
      {over && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-orange-800 dark:text-orange-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Time constraint, not priority alone: this day needs {c.overloadDays} extra day{c.overloadDays === 1 ? '' : 's'} to stay realistic.
        </p>
      )}
    </div>
  );
}

function ReasonRow({ reason }: { reason: RecommendationReason }) {
  return (
    <li className="flex items-start gap-2 text-xs">
      {reason.direction === 'increases'
        ? <TrendingUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
        : reason.direction === 'decreases'
          ? <TrendingDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          : <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />}
      <span className="text-slate-600 dark:text-slate-300">
        <span className="font-medium text-slate-800 dark:text-slate-100">{reason.title}.</span> {reason.detail}
      </span>
    </li>
  );
}
