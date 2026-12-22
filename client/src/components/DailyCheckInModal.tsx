import { useEffect, useState } from 'react';
import { Moon, Sun, Sunrise, BatteryLow, Clock3, Loader2 } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../context/ToastContext';

type SleepQuality = 'poor' | 'okay' | 'good' | 'great';

const options: Array<{
  value: SleepQuality;
  label: string;
  hint: string;
  factor: string;
  icon: typeof Moon;
}> = [
  { value: 'poor', label: 'Poor', hint: 'Barely slept or woke up tired', factor: '65% capacity', icon: BatteryLow },
  { value: 'okay', label: 'Okay', hint: 'Some rest, not fully refreshed', factor: '85% capacity', icon: Sunrise },
  { value: 'good', label: 'Good', hint: 'Slept well enough', factor: '100% capacity', icon: Sun },
  { value: 'great', label: 'Great', hint: 'Fully rested and energetic', factor: '110% capacity', icon: Moon },
];

export function DailyCheckInGate() {
  const { show } = useToast();
  const [open, setOpen] = useState(false);
  const [sleepQuality, setSleepQuality] = useState<SleepQuality>('good');
  const [workingHours, setWorkingHours] = useState(8);
  const [saving, setSaving] = useState(false);
  const [completedTodayHours, setCompletedTodayHours] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.checkIn.today()
      .then(res => {
        if (cancelled || res.checkedIn) return;
        if (res.checkIn) {
          setSleepQuality(res.checkIn.sleepQuality as SleepQuality);
          setWorkingHours(res.checkIn.workingHours);
        }
        setOpen(true);
      })
      .catch(() => {
        // A check-in API failure should never block the app.
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const openManual = async () => {
      try {
        const [res, tasks] = await Promise.all([api.checkIn.today(), api.tasks.list()]);
        if (res.checkIn) {
          setSleepQuality(res.checkIn.sleepQuality as SleepQuality);
          setWorkingHours(res.checkIn.workingHours);
        }
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const end = new Date(start.getTime() + 86400000 - 1);
        const doneToday = tasks.filter(t => {
          if (t.status !== 'Completed') return false;
          if (t.completedAt) {
            const completed = new Date(t.completedAt);
            return completed >= start && completed <= end;
          }
          return Boolean(t.deadline && new Date(t.deadline) >= start && new Date(t.deadline) <= end);
        });
        setCompletedTodayHours(doneToday.reduce((sum, t) => sum + Math.max(0, t.estimatedDuration ?? 60), 0) / 60);
      } catch {
        setCompletedTodayHours(null);
        // ignore; allow editing with current/default values
      }
      setOpen(true);
    };
    window.addEventListener('taskflow:open-checkin', openManual);
    return () => window.removeEventListener('taskflow:open-checkin', openManual);
  }, []);

  const submit = async () => {
    setSaving(true);
    try {
      await api.checkIn.save({ sleepQuality, workingHours });
      setOpen(false);
      show('Daily check-in saved. Recommendations now use today’s capacity.', 'success');
      window.dispatchEvent(new Event('taskflow:checkin'));
    } catch (e: any) {
      show(e.message || 'Could not save check-in', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const now = new Date();
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);
  const remainingHours = Math.max(0, Math.round(((endOfDay.getTime() - now.getTime()) / 3600000) * 2) / 2);
  const suggestedHours = Math.min(16, remainingHours);
  const showCapacityWarning = workingHours > remainingHours + 0.25 && remainingHours < 16;
  const timeLabel = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" />
      <div className="relative w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-lg font-semibold">
          <Moon className="h-5 w-5 text-indigo-600" /> Daily check-in
        </div>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Asked once a day after login. TaskFlow uses this to decide whether today’s task list is realistic, not just whether a deadline looks close.
        </p>

        <div className="mt-5">
          <div className="text-sm font-medium">How well did you sleep?</div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {options.map(o => {
              const Icon = o.icon;
              const active = sleepQuality === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => setSleepQuality(o.value)}
                  className={`rounded-xl border p-3 text-left transition-colors ${active ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500 dark:bg-indigo-950/30' : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'}`}
                >
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Icon className="h-4 w-4 text-indigo-500" /> {o.label}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{o.hint}</div>
                  <div className="mt-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-300">{o.factor}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5">
          <label className="flex items-center gap-2 text-sm font-medium" htmlFor="working-hours">
            <Clock3 className="h-4 w-4 text-indigo-600" /> How many hours can you work today?
          </label>
          <div className="mt-2 flex items-center gap-3">
            <input
              id="working-hours"
              type="range"
              min={0}
              max={16}
              step={0.5}
              value={workingHours}
              onChange={e => setWorkingHours(Number(e.target.value))}
              className="w-full"
            />
            <input
              type="number"
              min={0}
              max={16}
              step={0.5}
              value={workingHours}
              onChange={e => setWorkingHours(Math.min(16, Math.max(0, Number(e.target.value))))}
              className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Effective capacity = {workingHours} hours × sleep factor. We compare this with the tasks due that day before recommending an extension.
          </p>
        </div>

        {showCapacityWarning && (
          <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <div className="font-medium">Work capacity looks high for the time left today</div>
            <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
              It&apos;s {timeLabel}, so only about {remainingHours}h are left in this day, but you entered {workingHours}h.{completedTodayHours != null && completedTodayHours > 0 ? ` You have about ${Math.round(completedTodayHours * 10) / 10}h of tasks already completed today.` : ''} If you&apos;re recording completed work as evidence, you can continue. Otherwise, reduce your work hours to keep today balanced and smooth.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setWorkingHours(suggestedHours)}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-slate-800"
              >
                Set to {suggestedHours}h
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={saving}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Continue anyway'}
              </button>
            </div>
          </div>
        )}

        {!showCapacityWarning && (
          <button
            onClick={submit}
            disabled={saving}
            className="mt-6 w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {saving ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : 'Save and continue'}
          </button>
        )}
      </div>
    </div>
  );
}
