import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { clampDailyGoal, getDailyGoal, getDailyGoalProgress, DEFAULT_DAILY_GOAL } from '../daily-goal.ts';
import type { AppData } from '../../types.ts';

function makeData(quizHistory: { date: string; total: number }[], dailyGoal?: number): AppData {
  return {
    studiedTopics: [],
    topicProgress: {},
    questionResults: {},
    quizHistory: quizHistory.map((q, i) => ({ ...q, id: `q${i}`, date: q.date, score: q.total, mode: 'quick', total: q.total })) as never,
    lastOpenedTopic: '',
    ...(dailyGoal !== undefined ? { dailyGoal } : {}),
  } as AppData;
}

function localIso(dayOffset = 0, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

describe('daily goal', () => {
  it('clamps goal to sane bounds', () => {
    assert.equal(clampDailyGoal(0), 1);
    assert.equal(clampDailyGoal(-5), 1);
    assert.equal(clampDailyGoal(1000), 200);
    assert.equal(clampDailyGoal(12.6), 13);
    assert.equal(clampDailyGoal(Number.NaN), DEFAULT_DAILY_GOAL);
  });

  it('defaults to 10 when unset or invalid', () => {
    assert.equal(getDailyGoal({} as AppData), 10);
    assert.equal(getDailyGoal(makeData([], Number.NaN)), 10);
  });

  it('counts only today’s questions, local time', () => {
    const data = makeData([
      { date: localIso(0, 9), total: 4 },
      { date: localIso(0, 14), total: 3 },
      { date: localIso(-1, 10), total: 100 },
      { date: 'not-a-date', total: 50 },
    ]);
    const p = getDailyGoalProgress(data);
    assert.equal(p.answered, 7);
    assert.equal(p.goal, 10);
    assert.equal(p.percent, 70);
    assert.equal(p.complete, false);
    assert.equal(p.remaining, 3);
  });

  it('completes at the goal and caps percent at 100', () => {
    const data = makeData([{ date: localIso(0), total: 15 }]);
    const p = getDailyGoalProgress(data);
    assert.equal(p.complete, true);
    assert.equal(p.percent, 100);
    assert.equal(p.remaining, 0);
  });

  it('is complete with zero answered when goal is met trivially (goal >= 1)', () => {
    const p = getDailyGoalProgress(makeData([]), );
    assert.equal(p.complete, false);
  });
});
