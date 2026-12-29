import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useAuth } from '../../auth';
import { getEmployeeProfile } from '../config/induction.config';
import { getAssessmentForTopics, getChapterParts } from '../data/chapterContent';
import { inductionLearningApi } from '../inductionLearning.api';
import { inductionLearningStore } from '../store/inductionLearningStore';

type SyncStatus = 'loading' | 'synced' | 'saving' | 'error';

/**
 * The layout owns one sync lifecycle for the entire induction route tree.
 */
export function useInductionLearningSync() {
  const { user } = useAuth();
  const snapshot = useSyncExternalStore(
    inductionLearningStore.subscribe,
    inductionLearningStore.getSnapshot,
    inductionLearningStore.getSnapshot,
  );
  const [hydratedUserId, setHydratedUserId] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('loading');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncRevision, setSyncRevision] = useState(0);
  const saveInFlightRef = useRef(false);
  const flushSaveRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!user?.id) {
      setHydratedUserId(null);
      setSyncStatus('synced');
      setSyncError(null);
      return;
    }

    let active = true;
    inductionLearningStore.switchEmployee(user.id);
    setHydratedUserId(null);
    setSyncStatus('loading');
    setSyncError(null);

    inductionLearningApi
      .getState()
      .then(({ state }) => {
        if (!active) return;
        if (state) inductionLearningStore.restoreState(state);
        setHydratedUserId(user.id);
        setSyncStatus('synced');
      })
      .catch((error: unknown) => {
        if (!active) return;
        setHydratedUserId(user.id);
        setSyncStatus('error');
        setSyncError(
          error instanceof Error
            ? error.message
            : 'Could not load your saved induction progress.',
        );
      });

    return () => {
      active = false;
    };
  }, [user?.id]);

  flushSaveRef.current = async () => {
    if (
      !user?.id ||
      hydratedUserId !== user.id ||
      saveInFlightRef.current
    ) {
      return;
    }

    saveInFlightRef.current = true;
    const stateToSave = inductionLearningStore.getSnapshot().state;
    setSyncStatus('saving');
    try {
      const saved = await inductionLearningApi.saveState(stateToSave);
      if (saved.state) inductionLearningStore.restoreState(saved.state);
      setSyncStatus('synced');
      setSyncError(null);
    } catch (error) {
      setSyncStatus('error');
      setSyncError(
        error instanceof Error
          ? error.message
          : 'Could not save your induction progress.',
      );
    } finally {
      saveInFlightRef.current = false;
      if (inductionLearningStore.getSnapshot().state !== stateToSave) {
        window.setTimeout(() => void flushSaveRef.current(), 0);
      }
    }
  };

  useEffect(() => {
    if (!user?.id || hydratedUserId !== user.id) return;

    const timer = window.setTimeout(() => void flushSaveRef.current(), 800);

    return () => window.clearTimeout(timer);
  }, [hydratedUserId, snapshot.state, syncRevision, user?.id]);

  const retrySync = () => setSyncRevision((revision) => revision + 1);

  return {
    loading: Boolean(user?.id && hydratedUserId !== user.id && syncStatus === 'loading'),
    error: syncError,
    syncStatus,
    retrySync,
  };
}

/**
 * Single hook for the induction journey. Locking, progress and attempt history
 * all come from the store so UI components never calculate unlock rules.
 */
export function useInductionLearning() {
  const { user } = useAuth();
  const snapshot = useSyncExternalStore(
    inductionLearningStore.subscribe,
    inductionLearningStore.getSnapshot,
    inductionLearningStore.getSnapshot,
  );
  const employee = useMemo(
    () => getEmployeeProfile(),
    [
      user?.id,
      user?.name,
      user?.email,
      user?.employeeId,
      user?.department,
      user?.designation,
      user?.avatar,
    ],
  );

  return {
    ...snapshot,
    employee,
    loading: false,
    error: null as string | null,
    syncStatus: 'synced' as SyncStatus,
    retrySync: () => undefined,
    refresh: () => inductionLearningStore.refreshFromStorage(),
    startReading: inductionLearningStore.startReading,
    markReadingComplete: inductionLearningStore.markReadingComplete,
    submitAssessment: inductionLearningStore.submitAssessment,
    saveWelcomeVideoProgress: inductionLearningStore.saveWelcomeVideoProgress,
    markWelcomeVideoComplete: inductionLearningStore.markWelcomeVideoComplete,
    markNotificationRead: inductionLearningStore.markNotificationRead,
    markAllNotificationsRead: inductionLearningStore.markAllNotificationsRead,
    resetProgress: inductionLearningStore.resetProgress,
  };
}

export function useChapterLearning(chapterNumber: number) {
  const induction = useInductionLearning();
  const chapter =
    induction.chapters.find((item) => item.chapterNumber === chapterNumber) ?? null;

  // Someone who passed some parts before the chapters were grouped is only asked about the rest.
  const quizTopics = chapter?.quizTopics.join(',') ?? '';
  const assessment = useMemo(
    () => (quizTopics ? getAssessmentForTopics(chapterNumber, quizTopics.split(',').map(Number)) : null),
    [chapterNumber, quizTopics],
  );

  return {
    ...induction,
    chapter,
    parts: getChapterParts(chapterNumber),
    assessment,
  };
}
