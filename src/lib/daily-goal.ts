import type { AppData } from '@/types';

export const DEFAULT_DAILY_GOAL = 10;
export const MIN_DAILY_GOAL = 1;
export const MAX_DAILY_GOAL = 200;

export function clampDailyGoal(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_DAILY_GOAL;
  return Math.min(MAX_DAILY_GOAL, Math.max(MIN_DAILY_GOAL, Math.round(n)));
}

export function getDailyGoal(data: AppData): number {
  return clampDailyGoal(typeof data.dailyGoal === 'number' ? data.dailyGoal : DEFAULT_DAILY_GOAL);
}

export interface DailyGoalProgress {
  goal: number;
  answered: number;
  /** 0–100, capped */
  percent: number;
  complete: boolean;
  remaining: number;
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Questions answered today (local time) across all quiz history, vs the configured goal. */
export function getDailyGoalProgress(data: AppData, now: Date = new Date()): DailyGoalProgress {
  const goal = getDailyGoal(data);
  let answered = 0;
  for (const q of data.quizHistory ?? []) {
    if (!q.date) continue;
    const d = new Date(q.date);
    if (Number.isNaN(d.getTime())) continue;
    if (isSameLocalDay(d, now)) answered += q.total;
  }
  const percent = goal > 0 ? Math.min(100, Math.round((answered / goal) * 100)) : 0;
  return { goal, answered, percent, complete: answered >= goal, remaining: Math.max(0, goal - answered) };
}
