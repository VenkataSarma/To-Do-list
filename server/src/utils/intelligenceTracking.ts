import type { PrismaClient } from '@prisma/client';

type PrismaLike = Pick<PrismaClient, 'task' | 'deadlineChange' | 'recommendationEvent'>;

const DAY_MS = 86_400_000;

interface DeadlineInfo {
  deadline: Date | null;
  deadlineChange?: {
    shiftDays: number;
    shiftMinutes: number;
    direction: string;
  } | null;
}

export interface DeadlineChangeInput {
  userId: number;
  taskId: number;
  taskTitle: string;
  previousDeadline: Date | null;
  newDeadline: Date | null;
  source?: string;
  createdAt?: Date;
}

function deadlineChanged(prev: Date | null, next: Date | null) {
  return (prev?.getTime() ?? null) !== (next?.getTime() ?? null);
}

function describeChange(prev: Date | null, next: Date | null) {
  const shiftMs = (next?.getTime() ?? 0) - (prev?.getTime() ?? 0);
  const direction = !prev && next ? 'ADDED' : prev && !next ? 'REMOVED' : shiftMs > 0 ? 'EXTENDED' : 'SHORTENED';
  return {
    direction,
    shiftMs,
    shiftMinutes: Math.round(shiftMs / 60_000),
    shiftDays: shiftMs / DAY_MS,
  };
}

export async function recordDeadlineChange(prisma: PrismaLike, input: DeadlineChangeInput) {
  const { previousDeadline, newDeadline } = input;
  if (!deadlineChanged(previousDeadline, newDeadline)) return null;
  const change = describeChange(previousDeadline, newDeadline);

  await prisma.deadlineChange.create({
    data: {
      userId: input.userId,
      taskId: input.taskId,
      taskTitleSnapshot: input.taskTitle,
      previousDeadline,
      newDeadline,
      direction: change.direction,
      shiftMinutes: change.shiftMinutes,
      shiftDays: change.shiftDays,
      source: input.source ?? 'manual',
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });

  // Keep denormalized counters in sync from the authoritative event log.
  const [total, positiveShift] = await Promise.all([
    prisma.deadlineChange.count({ where: { taskId: input.taskId } }),
    prisma.deadlineChange.aggregate({
      where: { taskId: input.taskId, direction: 'EXTENDED' },
      _sum: { shiftDays: true },
    }),
  ]);
  await prisma.task.update({
    where: { id: input.taskId },
    data: {
      postponementCount: total,
      postponedDays: positiveShift._sum.shiftDays ?? 0,
    },
  });

  return change;
}

export interface RecommendationShownInput {
  userId: number;
  taskId: number;
  taskTitle: string;
  task: DeadlineInfo;
  version: string;
  onTimeProbability: number;
  riskLevel: string;
  suggestedDeadline: Date | null;
  suggestedExtensionMinutes: number;
  shownAt?: Date;
}

export async function recordRecommendationShown(prisma: PrismaLike, input: RecommendationShownInput) {
  const created = await prisma.recommendationEvent.create({
    data: {
      userId: input.userId,
      taskId: input.taskId,
      taskTitleSnapshot: input.taskTitle,
      recommendationVersion: input.version,
      shownAt: input.shownAt ?? new Date(),
      originalDeadline: input.task.deadline,
      suggestedDeadline: input.suggestedDeadline,
      suggestedExtensionMinutes: input.suggestedExtensionMinutes,
      onTimeProbability: input.onTimeProbability,
      riskLevel: input.riskLevel,
      action: input.suggestedDeadline && input.suggestedExtensionMinutes > 0 ? 'SHOWN' : 'NO_EXTENSION_NEEDED',
      actionAt: input.shownAt ?? new Date(),
      outcome: 'PENDING',
      taskPostponementCount: input.task.deadlineChange?.shiftDays ? 1 : 0,
      taskPostponedDays: input.task.deadlineChange?.shiftDays ?? 0,
    },
  });
  return created.id;
}

export async function recordRecommendationIgnored(
  prisma: PrismaLike,
  userId: number,
  taskId: number,
  originalDeadline: Date | null,
  ignoredAt: Date = new Date()
) {
  await prisma.recommendationEvent.updateMany({
    where: {
      userId,
      taskId,
      action: 'SHOWN',
      suggestedDeadline: { not: null },
    },
    data: { action: 'DEADLINE_IGNORED', actionAt: ignoredAt },
  });
}

function sameLocalMinute(a: Date | null, b: Date | null) {
  if (!a || !b) return false;
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate()
    && a.getHours() === b.getHours()
    && a.getMinutes() === b.getMinutes();
}

export async function recordRecommendationAccepted(
  prisma: PrismaLike,
  userId: number,
  taskId: number,
  appliedDeadline: Date,
  source: 'manual' | 'recommendation' = 'manual',
  appliedAt: Date = new Date()
) {
  const event = await prisma.recommendationEvent.findFirst({
    where: {
      userId,
      taskId,
      action: 'SHOWN',
      suggestedDeadline: { not: null },
    },
    orderBy: { shownAt: 'desc' },
  });

  const accepted = sameLocalMinute(event?.suggestedDeadline ?? null, appliedDeadline);

  if (accepted && event) {
    await prisma.recommendationEvent.update({
      where: { id: event.id },
      data: { action: 'DEADLINE_ACCEPTED', actionAt: appliedAt },
    });
  }

  await recordDeadlineChange(prisma, {
    userId,
    taskId,
    taskTitle: event?.taskTitleSnapshot ?? 'Task',
    previousDeadline: event?.originalDeadline ?? null,
    newDeadline: appliedDeadline,
    source,
    createdAt: appliedAt,
  });

  return accepted;
}

export async function resolveRecommendationOutcomes(
  prisma: PrismaLike,
  userId: number,
  taskId: number,
  completedAt: Date,
  deadline: Date | null,
  forcedOutcome?: 'SKIPPED'
) {
  const wasLate = forcedOutcome === 'SKIPPED'
    ? null
    : Boolean(deadline && completedAt.getTime() > deadline.getTime());
  const outcome = forcedOutcome ?? (wasLate ? 'COMPLETED_LATE' : 'COMPLETED_ON_TIME');
  await prisma.recommendationEvent.updateMany({
    where: { userId, taskId, outcome: 'PENDING' },
    data: {
      outcome,
      outcomeAt: completedAt,
      completedAt: forcedOutcome === 'SKIPPED' ? null : completedAt,
      wasLate,
    },
  });
}
