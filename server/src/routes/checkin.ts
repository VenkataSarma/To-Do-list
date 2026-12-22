import { Router } from 'express';
import { z } from 'zod';
import prisma from '../prisma.js';

const router = Router();

const sleepQualities = ['poor', 'okay', 'good', 'great'] as const;

const schema = z.object({
  sleepQuality: z.enum(sleepQualities),
  workingHours: z.number().min(0).max(16),
});

function todayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

router.get('/today', async (req, res) => {
  try {
    const userId = req.user!.id;
    const date = todayKey();
    const row = await prisma.dailyCheckIn.findUnique({
      where: { userId_date: { userId, date } },
    });
    res.json({
      date,
      checkedIn: Boolean(row),
      checkIn: row
        ? { date: row.date, sleepQuality: row.sleepQuality, workingHours: row.workingHours }
        : null,
    });
  } catch {
    res.status(500).json({ error: 'Failed to read daily check-in' });
  }
});

router.post('/', async (req, res) => {
  try {
    const userId = req.user!.id;
    const body = schema.parse(req.body);
    const date = todayKey();
    const row = await prisma.dailyCheckIn.upsert({
      where: { userId_date: { userId, date } },
      create: {
        userId,
        date,
        sleepQuality: body.sleepQuality,
        workingHours: body.workingHours,
      },
      update: {
        sleepQuality: body.sleepQuality,
        workingHours: body.workingHours,
      },
    });
    res.json({
      date,
      checkedIn: true,
      checkIn: { date: row.date, sleepQuality: row.sleepQuality, workingHours: row.workingHours },
    });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Invalid check-in data' });
  }
});

export default router;
