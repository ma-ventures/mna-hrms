import { useCallback, useState } from 'react';

function load(key: string): number[] {
  try {
    const saved: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(saved) ? saved.filter((topic) => typeof topic === 'number') : [];
  } catch {
    return [];
  }
}

/**
 * Which parts of a chapter were read to the end, by topic number. Kept for the browser
 * session, so a refresh in the middle of a chapter does not mean reading it all again.
 */
export function useReadParts(employeeId: string, chapterNumber: number) {
  const key = `mna_induction_parts_${employeeId}_${chapterNumber}`;
  const [saved, setSaved] = useState(() => ({ key, topics: load(key) }));
  const readTopics = saved.key === key ? saved.topics : load(key);

  const markPartRead = useCallback(
    (topic: number) => {
      const current = load(key);
      const topics = current.includes(topic) ? current : [...current, topic];
      try {
        window.sessionStorage.setItem(key, JSON.stringify(topics));
      } catch {
        // Storage is full or blocked: it still counts until the page is refreshed.
      }
      setSaved((previous) => ({
        key,
        topics: previous.key === key ? [...new Set([...previous.topics, ...topics])] : topics,
      }));
    },
    [key],
  );

  return { readTopics, markPartRead };
}
