import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { Category, DailyState, Task, Team } from '../types';
import { TaskCard } from '../components/TaskCard';
import { TaskFormModal } from '../components/TaskFormModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useToast } from '../context/ToastContext';
import { Clock3, Plus, Search } from 'lucide-react';

interface Props { quickAddSignal?: number; mode?: 'all' | 'today' | 'upcoming' | 'completed' | 'skipped'; scope?: 'all' | 'personal' | 'team'; teamId?: number; }

const sleepFactors: Record<string, number> = { poor: 0.65, okay: 0.85, good: 1, great: 1.1 };
const defaultWorkingHours = 8;

function formatHours(minutes: number) {
  const hours = Math.max(0, minutes) / 60;
  return `${Math.round(hours * 10) / 10}h`;
}

export function TasksPage({ quickAddSignal, mode = 'all', scope = 'personal', teamId }: Props) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [priority, setPriority] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [daily, setDaily] = useState<DailyState | null>(null);
  const { show } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const params: any = { scope };
      if (teamId) params.teamId = teamId;
      const [t, c, tm] = await Promise.all([api.tasks.list(params), api.categories.list(), api.teams.list()]);
      setTasks(t); setCategories(c); setTeams(tm);
    } catch (e: any) { show(e.message || 'Failed to load tasks', 'error'); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [scope, teamId]);
  useEffect(() => {
    let cancelled = false;
    const loadDaily = async () => {
      try {
        const res = await api.checkIn.today();
        if (!cancelled) setDaily(res.checkIn);
      } catch {
        if (!cancelled) setDaily(null);
      }
    };
    void loadDaily();
    const refresh = () => { void loadDaily(); };
    window.addEventListener('taskflow:checkin', refresh);
    return () => { cancelled = true; window.removeEventListener('taskflow:checkin', refresh); };
  }, []);
  useEffect(() => { if (quickAddSignal) { setEditing(null); setModalOpen(true); } }, [quickAddSignal]);

  const filtered = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23,59,59,999);
    let list = [...tasks];
    if (mode === 'completed') list = list.filter(t => t.status === 'Completed');
    if (mode === 'skipped') list = list.filter(t => t.status === 'Skipped');
    if (mode === 'today') list = list.filter(t => t.deadline && new Date(t.deadline) >= startOfToday && new Date(t.deadline) <= endOfToday && t.status !== 'Completed' && t.status !== 'Skipped');
    if (mode === 'upcoming') list = list.filter(t => t.deadline && new Date(t.deadline) > endOfToday && t.status !== 'Completed' && t.status !== 'Skipped');
    if (search) {
      const s = search.toLowerCase();
      list = list.filter(t => t.title.toLowerCase().includes(s) || (t.description || '').toLowerCase().includes(s));
    }
    if (priority) list = list.filter(t => t.priority === priority);
    if (categoryId) list = list.filter(t => String(t.categoryId || '') === categoryId);
    if (status && mode === 'all') list = list.filter(t => t.status === status);
    const prioRank: any = { Critical: 4, High: 3, Medium: 2, Low: 1 };
    list.sort((a,b) => {
      if (sortBy === 'deadline') return (a.deadline ? new Date(a.deadline).getTime() : Infinity) - (b.deadline ? new Date(b.deadline).getTime() : Infinity);
      if (sortBy === 'priority') return (prioRank[b.priority]||0) - (prioRank[a.priority]||0);
      if (sortBy === 'progress') return b.progress - a.progress;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    return list;
  }, [tasks, search, priority, categoryId, status, sortBy, mode]);

  const todayWork = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const minutesFor = (t: Task) => Math.max(0, t.estimatedDuration ?? 60);
    const dueTodayAll = tasks.filter(t =>
      t.deadline && new Date(t.deadline) >= startOfToday && new Date(t.deadline) <= endOfToday && t.status !== 'Skipped'
    );
    const remainingTasks = dueTodayAll.filter(t => t.status !== 'Completed');
    const completedTasks = dueTodayAll.filter(t => t.status === 'Completed');
    const allottedMinutes = dueTodayAll.reduce((sum, t) => sum + minutesFor(t), 0);
    const completedMinutes = completedTasks.reduce((sum, t) => sum + minutesFor(t), 0);
    const remainingMinutes = remainingTasks.reduce((sum, t) => sum + minutesFor(t), 0);
    return { dueTodayAll, remainingTasks, completedTasks, allottedMinutes, completedMinutes, remainingMinutes };
  }, [tasks]);

  const save = async (data: any) => {
    try {
      if (editing) { await api.tasks.update(editing.id, data); show('Task updated', 'success'); }
      else { await api.tasks.create(data); show('Task created', 'success'); }
      await load();
    } catch (e: any) { show(e.message || 'Save failed', 'error'); throw e; }
  };
  const doDelete = async () => {
    if (!deleting) return;
    try { await api.tasks.delete(deleting.id); show('Task deleted', 'success'); setDeleting(null); await load(); }
    catch (e: any) { show(e.message || 'Delete failed', 'error'); }
  };
  const toggleComplete = async (task: Task) => {
    try {
      const next = task.status === 'Completed' ? 'Pending' : 'Completed';
      await api.tasks.updateStatus(task.id, next);
      show(next === 'Completed' ? 'Task completed' : 'Task reopened', 'success');
      await load();
    } catch (e: any) { show(e.message || 'Update failed', 'error'); }
  };
  const changeStatus = async (task: Task, s: Task['status']) => {
    try {
      await api.tasks.updateStatus(task.id, s);
      show(s === 'Skipped' ? 'Task marked skipped' : s === 'Completed' ? 'Task completed' : 'Status updated', 'success');
      await load();
    } catch (e: any) { show(e.message || 'Failed', 'error'); }
  };
  const changeProgress = async (task: Task, p: number) => {
    try { await api.tasks.updateProgress(task.id, p); await load(); } catch (e: any) { show(e.message || 'Failed', 'error'); }
  };

  const workingHours = daily?.workingHours ?? defaultWorkingHours;
  const capacityMinutes = workingHours * 60;
  const freeMinutes = capacityMinutes - todayWork.allottedMinutes;
  const sleepFactor = sleepFactors[daily?.sleepQuality ?? ''] ?? 1;
  const effectiveHours = workingHours * sleepFactor;
  const usedPercent = capacityMinutes > 0
    ? Math.min(100, Math.round((todayWork.allottedMinutes / capacityMinutes) * 100))
    : todayWork.allottedMinutes > 0 ? 100 : 0;
  const donePercent = capacityMinutes > 0
    ? Math.min(100, Math.round((todayWork.completedMinutes / capacityMinutes) * 100))
    : todayWork.allottedMinutes > 0 ? Math.round((todayWork.completedMinutes / Math.max(1, todayWork.allottedMinutes)) * 100) : 0;

  const title = mode === 'today' ? 'Today' : mode === 'upcoming' ? 'Upcoming' : mode === 'completed' ? 'Completed Tasks' : mode === 'skipped' ? 'Skipped Tasks'
    : scope === 'team' ? 'Team Tasks' : scope === 'personal' ? 'My Tasks' : 'Tasks';
  const subtitle = scope === 'team' ? 'View and collaborate on team tasks. Team members can monitor each other’s team tasks.' : 'Manage and organize your personal tasks';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
        </div>
        <button onClick={()=>{setEditing(null); setModalOpen(true);}} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"><Plus className="h-4 w-4"/> New Task</button>
      </div>

      {mode === 'today' && (
        <div className={`rounded-xl border p-4 ${freeMinutes < 0 ? 'border-orange-200 bg-orange-50/70 dark:border-orange-900 dark:bg-orange-950/20' : 'border-indigo-200 bg-gradient-to-r from-indigo-50 to-white dark:border-indigo-900 dark:from-indigo-950/30 dark:to-slate-900'}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-indigo-900 dark:text-indigo-200">
                <Clock3 className="h-4 w-4" /> Today's work capacity
              </div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                You can work <span className="font-semibold text-slate-900 dark:text-slate-100">{workingHours}h</span> today
                {daily ? '.' : ' (default until you complete the daily check-in).'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${daily ? 'border-indigo-200 bg-white text-indigo-700 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300' : 'border-amber-200 bg-white text-amber-700 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-300'}`}>
                {daily ? `${daily.sleepQuality} sleep` : 'Check-in pending'}
              </span>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('taskflow:open-checkin'))}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Edit check-in
              </button>
            </div>
          </div>
          <div className="mt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {formatHours(todayWork.allottedMinutes)}{' '}
                <span className="text-sm font-normal text-slate-500 dark:text-slate-400">allotted out of {workingHours}h available</span>
              </div>
              <div className={`rounded-full border px-2.5 py-1 text-xs font-medium ${freeMinutes < 0 ? 'border-red-200 bg-white text-red-700 dark:border-red-900 dark:bg-slate-900 dark:text-red-300' : 'border-emerald-200 bg-white text-emerald-700 dark:border-emerald-900 dark:bg-slate-900 dark:text-emerald-300'}`}>
                {freeMinutes < 0 ? `${formatHours(-freeMinutes)} over capacity` : `${formatHours(freeMinutes)} free`}
              </div>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
              <div className="relative h-full w-full">
                <div className={`absolute inset-y-0 left-0 ${freeMinutes < 0 ? 'bg-red-400/60' : 'bg-indigo-300/70 dark:bg-indigo-800/70'}`} style={{ width: `${usedPercent}%` }} />
                <div className="absolute inset-y-0 left-0 bg-emerald-500" style={{ width: `${Math.min(usedPercent, donePercent)}%` }} />
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>{todayWork.dueTodayAll.length} task{todayWork.dueTodayAll.length === 1 ? '' : 's'} planned today</span>
              <span className="text-emerald-700 dark:text-emerald-400">Done: {formatHours(todayWork.completedMinutes)}</span>
              <span>To do: {formatHours(todayWork.remainingMinutes)}</span>
              <span>Sleep-adjusted capacity: {Math.round(effectiveHours * 10) / 10}h ({sleepFactor}x)</span>
              <span>{freeMinutes < 0 ? 'Consider moving a deadline to protect the rest of your day.' : 'Allotted time stays fixed; completing a task does not increase free time.'}</span>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 space-y-3">
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search by title or description" className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
          </div>
          <select value={priority} onChange={e=>setPriority(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
            <option value="">All Priorities</option><option>Low</option><option>Medium</option><option>High</option><option>Critical</option>
          </select>
          {scope !== 'team' && (
            <select value={categoryId} onChange={e=>setCategoryId(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
              <option value="">All Categories</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          {mode === 'all' && (
            <select value={status} onChange={e=>setStatus(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
              <option value="">All Statuses</option><option>Pending</option><option>In Progress</option><option>Completed</option><option>Skipped</option>
            </select>
          )}
          <select value={sortBy} onChange={e=>setSortBy(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
            <option value="createdAt">Sort: Created</option>
            <option value="deadline">Sort: Deadline</option>
            <option value="priority">Sort: Priority</option>
            <option value="progress">Sort: Progress</option>
          </select>
        </div>
      </div>

      {loading ? <div className="text-sm text-slate-500">Loading tasks...</div> : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-slate-500 dark:border-slate-700">
          <p className="font-medium">No tasks found</p>
          <p className="text-sm mt-1">{scope === 'team' ? 'Create a team task or ask your host to add you to a team.' : 'Try adjusting filters or create a new task.'}</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {filtered.map(task => (
            <TaskCard key={task.id} task={task}
              onEdit={(t)=>{setEditing(t); setModalOpen(true);}}
              onDelete={(t)=>setDeleting(t)}
              onToggleComplete={toggleComplete}
              onStatusChange={changeStatus}
              onProgressChange={changeProgress}
            />
          ))}
        </div>
      )}

      <TaskFormModal open={modalOpen} onClose={()=>{setModalOpen(false); setEditing(null);}} onSave={save} initial={editing} categories={categories} teams={teams} defaultTeamId={scope === 'team' ? (teamId ?? null) : null} />
      <ConfirmDialog open={!!deleting} title="Delete task" message={`Are you sure you want to delete "${deleting?.title}"? This action cannot be undone. Activity history will be preserved.`} onCancel={()=>setDeleting(null)} onConfirm={doDelete} />
    </div>
  );
}
