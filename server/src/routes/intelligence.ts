import { Router } from 'express';
import { z } from 'zod';
import prisma from '../prisma.js';
import {
  buildRecommendation,
  loadDailyState,
  loadDayLoad,
  loadTeamWorkload,
  loadUserContext,
  type RecommendInput,
} from '../intelligence/recommend.js';
import { recordRecommendationShown } from '../utils/intelligenceTracking.js';

const router = Router();

const recommendSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional().nullable(),
  priority: z.enum(['Low', 'Medium', 'High', 'Critical', 'Urgent']).optional().nullable(),
  status: z.string().optional().nullable(),
  categoryId: z.number().int().optional().nullable(),
  categoryName: z.string().optional().nullable(),
  createdAt: z.string().datetime().optional().nullable(),
  deadline: z.string().datetime().optional().nullable(),
  scheduledDate: z.string().datetime().optional().nullable(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().nullable(),
  endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().nullable(),
  estimatedDuration: z.number().int().min(0).optional().nullable(),
  progress: z.number().int().min(0).max(100).optional().nullable(),
  teamId: z.number().int().optional().nullable(),
  teamName: z.string().optional().nullable(),
  taskId: z.number().int().optional().nullable(),
  trackRecommendation: z.boolean().optional(),
  isFirstTask: z.boolean().optional(),
  willCompleteByDeadline: z.boolean().optional().nullable(),
});

const taskInclude = {
  category: true,
  team: true,
  user: { select: { id: true, email: true, name: true } },
};

function toDate(v?: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Score a hypothetical task while it is being created or edited.
 * A task with no matching history is flagged for the introspection flow.
 */
router.post('/recommend', async (req, res) => {
  try {
    const userId = req.user!.id;
    const body = recommendSchema.parse(req.body);
    const now = new Date();
    const excludeTaskId = body.taskId ?? undefined;

    let categoryName = body.categoryName ?? null;
    if (!categoryName && body.categoryId) {
      const cat = await prisma.category.findFirst({
        where: { id: body.categoryId, userId },
        select: { name: true },
      });
      categoryName = cat?.name ?? null;
    }

    let teamName = body.teamName ?? null;
    let teamId = body.teamId ?? null;
    if (teamId) {
      const membership = await prisma.teamMember.findFirst({
        where: { teamId, userId },
        include: { team: { select: { name: true } } },
      });
      if (!membership) return res.status(403).json({ error: 'Not a team member' });
      teamName = teamName ?? membership.team.name;
    }

    const { history, workload } = await loadUserContext(prisma, userId, { excludeTaskId });
    if (teamId) Object.assign(workload, await loadTeamWorkload(prisma, teamId, excludeTaskId));

    const daily = await loadDailyState(prisma, userId, now);
    const dayLoad = await loadDayLoad(
      prisma,
      userId,
      toDate(body.deadline) ?? toDate(body.scheduledDate) ?? now,
      excludeTaskId
    );

    const input: RecommendInput = {
      title: body.title,
      description: body.description ?? null,
      priority: body.priority ?? 'Medium',
      status: body.status ?? 'Pending',
      categoryId: body.categoryId ?? null,
      categoryName,
      createdAt: body.createdAt ?? now.toISOString(),
      deadline: body.deadline ?? null,
      scheduledDate: body.scheduledDate ?? null,
      startTime: body.startTime ?? null,
      endTime: body.endTime ?? null,
      estimatedDuration: body.estimatedDuration ?? null,
      progress: body.progress ?? 0,
      teamId,
      teamName,
      isFirstTask: body.isFirstTask ?? false,
      willCompleteByDeadline: body.willCompleteByDeadline ?? null,
    };

    const recommendation = buildRecommendation(
      input,
      { history, workload, daily, dayLoad },
      now
    );

    // Log the actual advice shown for an existing task so we can later measure
    // whether the user accepted it and whether the outcome was on time.
    if (body.trackRecommendation && body.taskId) {
      try {
        await prisma.recommendationEvent.updateMany({
          where: { userId, taskId: body.taskId, action: 'SHOWN' },
          data: { action: 'DEADLINE_IGNORED', actionAt: now },
        });
        const trackedTask = await prisma.task.findFirst({
          where: { id: body.taskId, userId },
          include: { deadlineChanges: { select: { shiftDays: true, shiftMinutes: true, direction: true } } },
        });
        if (trackedTask) {
          await recordRecommendationShown(prisma, {
            userId,
            taskId: trackedTask.id,
            taskTitle: trackedTask.title,
            task: {
              deadline: trackedTask.deadline,
              deadlineChange: trackedTask.deadlineChanges.at(-1) ?? null,
            },
            version: recommendation.engine.version,
            onTimeProbability: recommendation.prediction.onTimeProbability,
            riskLevel: recommendation.prediction.riskLevel,
            suggestedDeadline: recommendation.prediction.suggestedDeadline
              ? new Date(recommendation.prediction.suggestedDeadline)
              : null,
            suggestedExtensionMinutes: recommendation.prediction.suggestedExtensionMinutes,
            shownAt: now,
          });
        } else {
          await prisma.recommendationEvent.updateMany({
            where: { userId, taskId: body.taskId, action: 'DEADLINE_IGNORED' },
            data: { action: 'SHOWN', actionAt: now },
          });
        }
      } catch {
        // Tracking must never break the recommendation response.
      }
    }

    res.json(recommendation);
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Failed to build recommendation' });
  }
});

/**
 * Rank all open, deadline-bound tasks the user can access by deadline risk.
 * Daily check-in capacity and that day's task load are applied to each task.
 */
router.get('/at-risk', async (req, res) => {
  try {
    const userId = req.user!.id;
    const now = new Date();
    const scope = (req.query.scope as string | undefined) ?? 'all';
    const teamIdQuery = req.query.teamId ? Number(req.query.teamId) : null;
    const minProbability = req.query.minProbability ? Number(req.query.minProbability) : 0.3;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

    const teamIds = (
      await prisma.teamMember.findMany({ where: { userId }, select: { teamId: true } })
    ).map(m => m.teamId);

    const accessOr: any[] = [{ userId, teamId: null }];
    if (teamIds.length) accessOr.push({ teamId: { in: teamIds } });

    const where: any = {
      AND: [
        { OR: accessOr },
        { status: { notIn: ['Completed', 'Skipped'] } },
        { deadline: { not: null } },
      ],
    };
    if (scope === 'personal') where.AND.push({ teamId: null, userId });
    if (scope === 'team') where.AND.push({ teamId: { in: teamIds.length ? teamIds : [-1] } });
    if (teamIdQuery) {
      if (!teamIds.includes(teamIdQuery)) return res.status(403).json({ error: 'Not a team member' });
      where.AND.push({ teamId: teamIdQuery });
    }

    const tasks = await prisma.task.findMany({
      where,
      include: taskInclude,
      orderBy: { deadline: 'asc' },
    });

    const { history, workload } = await loadUserContext(prisma, userId);
    const daily = await loadDailyState(prisma, userId, now);
    const teamWorkloads = new Map<number, Awaited<ReturnType<typeof loadTeamWorkload>>>();
    for (const tid of new Set(tasks.map(t => t.teamId).filter((v): v is number => Boolean(v)))) {
      teamWorkloads.set(tid, await loadTeamWorkload(prisma, tid));
    }

    const scored = tasks.map(task => {
      const teamWorkload = task.teamId ? teamWorkloads.get(task.teamId) : undefined;
      const targetDate = task.deadline ?? task.scheduledDate ?? now;
      const dayLoad = targetDate ? loadDayLoad(prisma, userId, targetDate, task.id) : null;
      // loadDayLoad is async; handled below.
      return { task, teamWorkload, dayLoad };
    });

    const resolved = await Promise.all(scored.map(async s => ({
      task: s.task,
      teamWorkload: s.teamWorkload,
      dayLoad: await s.dayLoad,
    })));

    const evaluated = resolved.map(s => {
      const task = s.task;
      const recommendation = buildRecommendation(
        {
          title: task.title,
          description: task.description,
          priority: task.priority,
          status: task.status,
          categoryId: task.categoryId,
          categoryName: task.category?.name ?? null,
          createdAt: task.createdAt.toISOString(),
          deadline: task.deadline?.toISOString() ?? null,
          scheduledDate: task.scheduledDate?.toISOString() ?? null,
          startTime: task.startTime,
          endTime: task.endTime,
          estimatedDuration: task.estimatedDuration,
          progress: task.progress,
          teamId: task.teamId,
          teamName: task.team?.name ?? null,
          isFirstTask: task.isFirstTask,
          willCompleteByDeadline: task.willCompleteByDeadline,
        },
        {
          history,
          workload: { ...workload, ...(s.teamWorkload ?? {}) },
          daily,
          dayLoad: s.dayLoad,
        },
        now
      );
      return { task, recommendation };
    });

    const filtered = evaluated
      .filter(s => s.recommendation.prediction.delayProbability >= minProbability)
      .sort((a, b) => b.recommendation.prediction.delayProbability - a.recommendation.prediction.delayProbability)
      .slice(0, limit)
      .map(s => ({
        task: s.task,
        prediction: s.recommendation.prediction,
        input: s.recommendation.input,
        reasons: s.recommendation.reasons.slice(0, 4),
        history: s.recommendation.history,
        schedule: s.recommendation.schedule,
        workload: s.recommendation.workload,
        daily: s.recommendation.daily,
        dayLoad: s.recommendation.dayLoad,
      }));

    res.json({
      generatedAt: now.toISOString(),
      model: {
        name: 'TaskFlow Advisor',
        version: evaluated[0]?.recommendation.engine.version ?? null,
        metrics: evaluated[0]?.recommendation.engine.metrics ?? null,
        dataset: evaluated[0]?.recommendation.engine.dataset ?? null,
      },
      evaluated: tasks.length,
      count: filtered.length,
      minProbability,
      daily,
      tasks: filtered,
    });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Failed to evaluate at-risk tasks' });
  }
});

router.get('/model', async (_req, res) => {
  try {
    const base = buildRecommendation(
      {
        title: 'Sample task',
        priority: 'Medium',
        createdAt: new Date().toISOString(),
        deadline: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      },
      {
        history: {
          completedWithDeadline: 0,
          completedLate: 0,
          lateRate: 0,
          smoothedLateRate: 0,
          avgDelayDays: 0,
          avgDurationDays: 0,
          samples: [],
        },
        workload: {
          openTasks: 0,
          overdue: 0,
          dueSoon: 0,
          highPriority: 0,
          inProgress: 0,
          plannedHours: 0,
        },
      }
    );
    res.json({ engine: base.engine, version: base.engine.version });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Failed to read model metadata' });
  }
});

export default router;
