import { useMemo, useState, useEffect } from 'react';
import { getAttentionItems, getDashboardRecommendation, buildDailyReviewTopicIds, firstUnmasteredPrereq } from '@/lib/attention';
import { Zap, ChevronRight, Flame } from 'lucide-react';
import { FEATURE_ICONS } from '@/lib/feature-icons';
import { useRouter } from '@/router';
import { useSubjectData } from '@/hooks/useSubjectData';
import { useSubjectSelection } from '@/contexts/subject-selection-context';
import { useData } from '@/hooks/useData';
import { listTrackDefinitions, getExamProfile, getTrackDefinition, type TrackId } from '@/data/tracks';
import { enrolledTrackIds, trackIcon, trackAccentClasses } from '@/lib/track-chrome';
import { getTopic } from '@/data/topics';
import { sectionMap } from '@/data/sections';
import { PageContainer, Card, ProgressBar, ScreenHeader, Button, ListRow, EmptyState } from '@/components/ui';
import { computeStreak, getWeakTopics } from '@/lib/streak';
import { getDailyGoalProgress } from '@/lib/daily-goal';
import { openTrackOptions } from '@/router/openTrack';
import { isTrackId } from '@/data/tracks';
import {
  getExamSessionConfigKey,
  getCountdownParts,
  formatCountdownShort,
  getNextSession,
  getExamCountdownTarget,
} from '@/lib/exam-schedule';
import { computeReadiness, readinessLabel } from '@/lib/readiness';
import { assessSavedDraftForResume } from '@/lib/quiz-session';
import type { DifficultyFilter, TimeLimitSetting } from '@/types';

function getGreeting(): string {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 17) return 'Good afternoon';
  if (h >= 17 && h < 21) return 'Good evening';
  return 'Burning the midnight oil';
}


export function DashboardScreen() {
  const { navigate } = useRouter();
  const sd = useSubjectData();
  const { setActiveTrack } = useSubjectSelection();
  const { data, trackMembership, setActiveEnrolledTrack } = useData();
  const enrolledTracks = enrolledTrackIds(trackMembership.enrollments);
  const hasEnrollment = enrolledTracks.length > 0;

  // Active workspace denominators (track + profile via useSubjectData)
  const workspaceTopicIds = useMemo(() => new Set(sd.topicsFor('all').map((t) => t.id)), [sd]);
  const workspaceSubjectIds = useMemo(
    () => new Set(sd.allSubjectsStats().map((s) => s.subjectId as string)),
    [sd],
  );
  const stats = sd.statsFor('all');
  const globalStats = stats;

  const trackTopicIds = workspaceTopicIds;
  const streakInfo = useMemo(
    () => computeStreak(data, workspaceTopicIds, workspaceSubjectIds),
    [data, workspaceTopicIds, workspaceSubjectIds],
  );
  const reviewDue = useMemo(() => sd.revisionQueueAll(), [sd]);
  const weakTopics = useMemo(() => getWeakTopics(data, trackTopicIds), [data, trackTopicIds]);
  const dailyGoal = useMemo(
    () => getDailyGoalProgress(data),
    [data],
  );

  const overallProgress = globalStats.totalTopics > 0
    ? Math.round((globalStats.studiedTopics / globalStats.totalTopics) * 100)
    : 0;

  // Live clock for exam countdown (1s tick; cheap)
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  const activeWorkspaceTrack = trackMembership.activeTrackId;
  const activeWorkspaceProfileId = activeWorkspaceTrack
    ? (trackMembership.enrollments[activeWorkspaceTrack]?.activeExamId ?? null)
    : null;
  const nextExam = useMemo(() => {
    const configuredSessions = activeWorkspaceTrack
      ? (data.examSessionsByProfile?.[getExamSessionConfigKey(activeWorkspaceTrack, activeWorkspaceProfileId)] ?? [])
      : [];
    return getNextSession(configuredSessions, now);
  }, [activeWorkspaceTrack, activeWorkspaceProfileId, data.examSessionsByProfile, now]);
  const examTarget = useMemo(
    () => (nextExam ? getExamCountdownTarget(nextExam, now) : null),
    [nextExam, now],
  );
  const examCountdown = useMemo(
    () => (examTarget ? getCountdownParts(examTarget.iso, now) : null),
    [examTarget, now],
  );

  const readiness = useMemo(
    () => computeReadiness(data, globalStats.totalTopics, trackTopicIds),
    [data, globalStats.totalTopics, trackTopicIds],
  );

  // Single recommendation source (attention.ts) — do not duplicate priority logic here
  const attention = useMemo(
    () => getAttentionItems(data, trackTopicIds, {
      getTopicExists: (id) => Boolean(getTopic(id)),
    }),
    [data, trackTopicIds],
  );
  const rec = useMemo(
    () => getDashboardRecommendation(attention, {
      getTopicTitle: (id) => getTopic(id)?.title,
      getTopicSectionLabel: (id) => {
        const topic = getTopic(id);
        return topic ? sectionMap[topic.sectionId]?.title : undefined;
      },
      isTopicStudied: (id) => data.studiedTopics.includes(id),
      getUnmasteredPrereq: (id) =>
        firstUnmasteredPrereq(id, data, (tid) => getTopic(tid)?.buildsOn),
    }),
    [attention, data],
  );
  const recHeadline = rec.headline;
  const recSubtext = rec.subtext;
  const recAction = rec.action;

  const workspaceTrackId = trackMembership.activeTrackId;
  const workspaceExamId = workspaceTrackId
    ? (trackMembership.enrollments[workspaceTrackId]?.activeExamId ?? null)
    : null;

  const draftAssessment = useMemo(() => {
    try {
      const raw = localStorage.getItem('examprep-quiz-progress');
      const workspaceFocus = workspaceTrackId
        ? { trackId: workspaceTrackId, examId: workspaceExamId }
        : null;
      return assessSavedDraftForResume(raw ? JSON.parse(raw) : null, workspaceFocus);
    } catch {
      return { status: 'none' as const };
    }
  }, [workspaceTrackId, workspaceExamId]);

  const resumableDraft = draftAssessment.status === 'eligible' ? draftAssessment.draft : null;

  const resumeQuizFromHome = () => {
    if (!resumableDraft) return;
    navigate({
      screen: 'quiz',
      mode: resumableDraft.mode,
      topicId: resumableDraft.topicId,
      topicIds: resumableDraft.topicIds,
      scope: resumableDraft.scope,
      subjectId: resumableDraft.subjectId,
      count: resumableDraft.count,
      difficulty: resumableDraft.difficulty as DifficultyFilter | undefined,
      timeLimit: resumableDraft.timeLimit as TimeLimitSetting | undefined,
      wrongPool: resumableDraft.wrongPool,
    });
  };


  const recNavigate = () => {
    const p = rec.payload;
    if (p.screen === 'topic' && p.topicId) {
      navigate({ screen: 'topic', topicId: p.topicId });
    } else if (p.screen === 'practice') {
      navigate({ screen: 'practice', mode: p.mode });
    } else if (p.screen === 'review') {
      navigate({ screen: 'review' });
    }
  };

  // Workspace-scoped topic ids for daily adaptive session (membership focus)
  const dailyTopicIds = useMemo(
    () => buildDailyReviewTopicIds(data, workspaceTopicIds, 6),
    [data, workspaceTopicIds],
  );
  const startDailyReview = () => {
    if (dailyTopicIds.length === 0) {
      navigate({ screen: 'practice', mode: 'quick' });
      return;
    }
    navigate({
      screen: 'quiz',
      mode: 'review',
      topicIds: dailyTopicIds,
      count: 8,
    });
  };


  const activeId = trackMembership.activeTrackId;
  const activeDef = activeId ? getTrackDefinition(activeId as TrackId) : null;
  const activeExamId = activeId
    ? (trackMembership.enrollments[activeId as TrackId]?.activeExamId ?? null)
    : null;
  const activeProfile = activeId && activeExamId
    ? getExamProfile(activeId as TrackId, activeExamId)
    : null;

  // ── Zero enrollments: membership shell only (no study dashboard) ──
  if (!hasEnrollment) {
    return (
      <PageContainer width="wide">
        <ScreenHeader
          title="Welcome"
          subtitle="Choose a track to begin. Preview freely — study and practice unlock only after you Begin."
        />
        <div className="space-y-2">
          {listTrackDefinitions()
            .filter((tr) => tr.status === 'available')
            .map((track) => {
              const Icon = trackIcon(track.id);
              const accent = trackAccentClasses(track.id);
              return (
                <Card key={track.id} elevation="interactive" className="p-4">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-btn ${accent.iconWrap} flex items-center justify-center shrink-0`}>
                      <Icon className="w-5 h-5 text-white" aria-hidden />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h2 className="font-semibold text-ink text-sm sm:text-base">{track.title}</h2>
                      <p className="text-xs sm:text-sm text-muted mt-0.5 line-clamp-2">{track.description}</p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => navigate({ ...openTrackOptions(track.id) })}
                      className="shrink-0"
                    >
                      Explore
                      <ChevronRight className="w-4 h-4" aria-hidden />
                    </Button>
                  </div>
                </Card>
              );
            })}
        </div>
        {/* Feature preview — fills empty space and sets expectations */}
        <div className="mt-8 pt-6 border-t border-slate-200">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted mb-4">What you get after beginning</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { Icon: FEATURE_ICONS.learn, label: 'Learn', desc: 'Topic notes & explanations' },
              { Icon: FEATURE_ICONS.practice, label: 'Practice', desc: 'Adaptive quiz sessions' },
              { Icon: FEATURE_ICONS.review, label: 'Review', desc: 'Spaced-repetition queue' },
              { Icon: FEATURE_ICONS.progress, label: 'Progress', desc: 'Accuracy & coverage stats' },
            ].map(({ Icon, label, desc }) => (
              <div key={label} className="rounded-card border border-slate-200 bg-white p-3.5 flex flex-col gap-2">
                <div className="w-9 h-9 rounded-btn bg-brand-50 flex items-center justify-center text-brand-700">
                  <Icon className="w-5 h-5" aria-hidden />
                </div>
                <div>
                  <p className="font-semibold text-ink text-sm">{label}</p>
                  <p className="text-xs text-muted mt-0.5 leading-relaxed">{desc}</p>
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted mt-5">
            Beginning a track adds it to My Tracks and sets your active workspace. You can enroll in more than one track.
          </p>
        </div>
      </PageContainer>
    );
  }

  const hasHistory =
    globalStats.questionsAnswered > 0 ||
    globalStats.studiedTopics > 0 ||
    (data.quizHistory?.length ?? 0) > 0;

  return (
    <PageContainer width="wide">
      <ScreenHeader
        title={getGreeting()}
        subtitle={
          activeDef
            ? `${activeDef.shortTitle}${activeProfile ? ` · ${activeProfile.shortLabel ?? activeProfile.title}` : ' · General preparation'}`
            : 'Set an enrolled track as your active workspace to focus study.'
        }
      />

      {/* Compact workspace switcher — secondary to header context */}
      {enrolledTracks.length > 1 && (
        <div className="flex flex-wrap gap-2 mb-5">
          {enrolledTracks.map((id) => {
            const def = getTrackDefinition(id);
            const isActive = trackMembership.activeTrackId === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (isActive) {
                    navigate({ ...openTrackOptions(id) });
                    return;
                  }
                  const sw = setActiveEnrolledTrack(id);
                  if (sw.ok) setActiveTrack(id);
                }}
                className={`px-3 py-1.5 rounded-chip text-xs font-semibold border transition-colors ${
                  isActive
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-ink-muted border-slate-200 hover:border-slate-300'
                }`}
              >
                {def.shortTitle}
              </button>
            );
          })}
        </div>
      )}

      {/* Primary next action — resume unfinished quiz when draft is valid */}
      <Card className="relative overflow-hidden p-5 sm:p-6 mb-6 border-brand-200 bg-gradient-to-br from-white via-white to-brand-50/80 shadow-card">
        {resumableDraft ? (
          <>
            <p className="text-label font-bold uppercase tracking-[0.12em] text-brand-700 mb-2">Pick up where you left off</p>
            <p className="text-xl sm:text-2xl font-semibold text-ink tracking-tight">Resume your quiz</p>
            <p className="text-sm text-muted mt-1 mb-4 max-w-xl leading-relaxed">
              You have a saved attempt ({resumableDraft.answers?.length ?? 0} answered of{' '}
              {resumableDraft.questionIds?.length ?? 0}). Continue where you left off — same questions and answers.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="lg" onClick={resumeQuizFromHome}>
                Resume quiz
                <ChevronRight className="w-4 h-4" aria-hidden />
              </Button>
              <Button variant="secondary" onClick={recNavigate}>
                {recAction}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-label font-bold uppercase tracking-[0.14em] text-brand-700 mb-2">Your next best step</p>
            <p className="text-xl sm:text-2xl font-semibold text-ink tracking-tight">{recHeadline}</p>
            <p className="text-sm text-muted mt-1 mb-4 max-w-xl leading-relaxed">{recSubtext}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="lg" onClick={recNavigate}>
                {recAction}
                <ChevronRight className="w-4 h-4" aria-hidden />
              </Button>
              {dailyTopicIds.length > 0 && (
                <Button variant="secondary" onClick={startDailyReview}>
                  <Zap className="w-4 h-4 text-brand-600" aria-hidden />
                  3-min review
                </Button>
              )}
            </div>
          </>
        )}
      </Card>

      {/* Progress summary — only when there is history; honest empty otherwise */}
      {hasHistory ? (
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 mb-6">
          <div className="rounded-card border border-slate-200/90 bg-white p-4 shadow-card transition-shadow hover:shadow-card-hover">
            <p className="text-xs text-muted">Topics studied</p>
            <p className="text-xl font-semibold text-ink mt-0.5">
              {globalStats.studiedTopics}
              <span className="text-sm font-normal text-muted">/{globalStats.totalTopics}</span>
            </p>
            <div className="mt-2">
              <ProgressBar
                value={overallProgress}
                size="sm"
                ariaLabel={`${overallProgress}% of topics studied`}
              />
            </div>
          </div>
          <div className="rounded-card border border-slate-200/90 bg-white p-4 shadow-card transition-shadow hover:shadow-card-hover">
            <p className="text-xs text-muted">Accuracy</p>
            <p className="text-xl font-semibold text-ink mt-0.5">
              {globalStats.questionsAnswered === 0 || globalStats.accuracy === null
                ? '—'
                : `${globalStats.accuracy}%`}
            </p>
            <p className="text-caption text-muted mt-1">
              {globalStats.questionsAnswered === 0
                ? 'No quiz attempts yet'
                : `${globalStats.questionsAnswered} answered`}
            </p>
          </div>
          <div className="rounded-card border border-slate-200/90 bg-white p-4 shadow-card transition-shadow hover:shadow-card-hover">
            <p className="text-xs text-muted">Streak</p>
            <p className="text-xl font-semibold text-ink mt-0.5 flex items-center gap-1.5">
              <Flame className="w-5 h-5 text-warning-500" aria-hidden />
              {streakInfo.streak}
            </p>
            <p className="text-label text-muted mt-1">
              {streakInfo.atRisk ? 'At risk today' : 'Keep it going'}
            </p>
          </div>
          <div className="rounded-card border border-slate-200/90 bg-white p-4 shadow-card transition-shadow hover:shadow-card-hover">
            <p className="text-xs text-muted">Daily goal</p>
            <div className="mt-0.5 flex items-center gap-2.5">
              <GoalRing percent={dailyGoal.percent} complete={dailyGoal.complete} />
              <div className="min-w-0">
                <p className="text-xl font-semibold text-ink">
                  {dailyGoal.answered}
                  <span className="text-sm font-normal text-muted">/{dailyGoal.goal}</span>
                </p>
                <p className="text-label text-muted mt-0.5">
                  {dailyGoal.complete ? 'Goal met — nice work' : `${dailyGoal.remaining} to go today`}
                </p>
                <button
                  type="button"
                  onClick={() => navigate({ screen: 'settings' })}
                  className="text-caption text-brand-700 hover:text-brand-800 underline underline-offset-2 mt-0.5"
                >
                  Change goal
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <Card className="mb-5 border-dashed border-slate-200">
          <EmptyState
            title="No study history yet"
            message="Open a subject and mark topics studied, or start a short practice session. Metrics appear after real activity — not zeros that look like scores."
            icon={<Zap className="w-8 h-8" />}
          />
        </Card>
      )}

      {/* Supporting: review / weak areas when real data exists */}
      {(reviewDue.length > 0 || weakTopics.length > 0) && (
        <Card className="p-4 mb-5">
          <h2 className="text-sm font-semibold text-ink mb-3">Focus areas</h2>
          <div className="space-y-2">
            {reviewDue.slice(0, 3).map((item) => {
              const topic = getTopic(item.topicId);
              return (
                <ListRow
                  key={item.topicId}
                  onClick={() => navigate({ screen: 'topic', topicId: item.topicId })}
                  className="justify-between"
                >
                  <span className="text-sm text-ink truncate">
                    {topic?.title ?? item.topicId}
                  </span>
                  <span className="text-caption font-medium text-warning-700 shrink-0">Due</span>
                </ListRow>
              );
            })}
            {weakTopics.slice(0, 2).map((w) => {
              const topic = getTopic(w.topicId);
              return (
                <ListRow
                  key={`w-${w.topicId}`}
                  onClick={() => navigate({ screen: 'topic', topicId: w.topicId })}
                  className="justify-between"
                >
                  <span className="text-sm text-ink truncate">
                    {topic?.title ?? w.topicId}
                  </span>
                  <span className="text-caption font-medium text-muted shrink-0">
                    {w.accuracy}%
                  </span>
                </ListRow>
              );
            })}
          </div>
          {reviewDue.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => navigate({ screen: 'review' })} className="mt-3">
              Open review queue
            </Button>
          )}
        </Card>
      )}

      {/* Workspace-scoped exam countdown; never invent a default date. */}
      {activeWorkspaceTrack && examCountdown && examTarget && (
        <Card className="p-4 mb-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-ink">Exam countdown</p>
              <p className="text-xs text-muted mt-0.5">{formatCountdownShort(examCountdown)}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => navigate({ screen: 'settings' })}>
              Sessions
            </Button>
          </div>
        </Card>
      )}

      {hasHistory && (
        <Card className="p-4 mb-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-ink">Readiness</p>
              <p className="text-xs text-muted mt-0.5">{readinessLabel(readiness.score)}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => navigate({ screen: 'progress' })}>
              Progress
            </Button>
          </div>
          {readiness.evidenceSufficient ? (
            <div className="mt-3 flex items-center gap-2">
              <ProgressBar value={readiness.score} max={100} size="sm" color="sky" ariaLabel={`Readiness ${readiness.score} out of 100`} />
              <span className="text-xs font-semibold text-ink-muted shrink-0">{Math.round(readiness.probMastered * 100)}% confident</span>
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted" role="note">
              Not enough quiz evidence yet — the readiness number becomes reliable after about 5 answered questions.
            </p>
          )}
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => navigate({ screen: 'learn' })}>Continue learning</Button>
        <Button variant="secondary" onClick={() => navigate({ screen: 'practice' })}>Practice</Button>
        {isTrackId(activeWorkspaceTrack) && (
          <Button variant="ghost" onClick={() => navigate({ ...openTrackOptions(activeWorkspaceTrack) })}>
            Track catalog
          </Button>
        )}
      </div>
    </PageContainer>
  );
}

/** Small SVG progress ring for the daily-goal stat tile. */
function GoalRing({ percent, complete }: { percent: number; complete: boolean }) {
  const r = 16;
  const c = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <svg
      width="40"
      height="40"
      viewBox="0 0 40 40"
      role="img"
      aria-label={`Daily goal ${clamped}% complete`}
      className="shrink-0"
    >
      <circle cx="20" cy="20" r={r} fill="none" strokeWidth="4" className="stroke-slate-200" />
      <circle
        cx="20"
        cy="20"
        r={r}
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        className={complete ? 'stroke-success-600' : 'stroke-brand-600'}
        strokeDasharray={c}
        strokeDashoffset={c * (1 - clamped / 100)}
        transform="rotate(-90 20 20)"
        style={{ transition: 'stroke-dashoffset 600ms ease, stroke 300ms ease' }}
      />
      {complete && (
        <path
          d="M13 20.5l4.5 4.5L27 16"
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="stroke-success-600"
        />
      )}
    </svg>
  );
}
