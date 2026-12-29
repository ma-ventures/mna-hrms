/**
 * YouTube link of the mandatory welcome video, shown before Chapter 1.
 * Left empty, the page plays public/induction/welcome-to-ma-ventures.mp4 instead.
 */
export const WELCOME_VIDEO_LINK: string = 'https://www.youtube.com/watch?v=C4MFW9AwS_g&list=PLSM54Mta-4Hs&index=18';

/**
 * YouTube video for each original handbook topic. Paste the link between the quotes.
 * The numbers are the 18 topics, not the 7 chapters: a chapter shows the videos of all
 * its topics (see CHAPTERS in chapterCatalog.ts).
 *
 * - Any normal YouTube link works (youtu.be/..., watch?v=..., shorts/..., live/...).
 * - Leave it empty ('') and the chapter simply has no video.
 * - Set the video to Unlisted (Private videos do not play here) with embedding allowed.
 */
export const CHAPTER_VIDEO_LINKS: Record<number, string> = {
  /* Welcome to MA Ventures */
  1: 'https://www.youtube.com/watch?v=PlUX47ARUBs&list=PLSM54Mta-4Hs&index=8',
  /* Purpose and Objectives of Employee Induction */
  2: 'https://www.youtube.com/watch?v=CVyLnHbR6-c&list=PLSM54Mta-4Hs&index=7',
  /* Understanding the Real Estate Industry */
  3: 'https://www.youtube.com/watch?v=6LIibqkHg6M&list=PLSM54Mta-4Hs&index=6',
  /* Types of Real Estate and Property Transactions */
  4: 'https://www.youtube.com/watch?v=Fg4Ulc3FiEY&list=PLSM54Mta-4Hs&index=4',
  /* Essential Real Estate Terminology */
  5: 'https://www.youtube.com/watch?v=qHfJIKI3690&list=PLSM54Mta-4Hs&index=2',
  /* Property Pricing and Cost Structure */
  6: 'https://www.youtube.com/watch?v=Aw0Xw-lTjSc&list=PLSM54Mta-4Hs&index=3',
  /* Property Documents and Approvals */
  7: 'https://www.youtube.com/watch?v=MPCSDzC_OQk&list=PLSM54Mta-4Hs&index=5',
  /* Understanding the Brokerage Business */
  8: 'https://www.youtube.com/watch?v=Jg6SiQRlrJY&list=PLSM54Mta-4Hs&index=1',
  /* The Complete Customer and Property Transaction Journey */
  9: 'https://www.youtube.com/watch?v=4y2wTKUwgrA&list=PLSM54Mta-4Hs&index=9',
  /* Brokerage Revenue and Commission */
  10: 'https://www.youtube.com/watch?v=tEO-FyPdqu4&list=PLSM54Mta-4Hs&index=10',
  /* Customer Service and Professional Communication */
  11: 'https://www.youtube.com/watch?v=nUAYAuR-J3s&list=PLSM54Mta-4Hs&index=17',
  /* Ethics, Integrity and Workplace Conduct */
  12: 'https://www.youtube.com/watch?v=R3e5ld6hNaw&list=PLSM54Mta-4Hs&index=11',
  /* Employee Responsibilities and HR Essentials */
  13: 'https://www.youtube.com/watch?v=OGO7AA_xD4g&list=PLSM54Mta-4Hs&index=12',
  /* Information Security, Data Privacy and Compliance */
  14: 'https://www.youtube.com/watch?v=TwqJlEC6Q-w&list=PLSM54Mta-4Hs&index=13',
  /* Team Coordination, Reporting and Performance */
  15: 'https://www.youtube.com/watch?v=ALTPBun1CUs&list=PLSM54Mta-4Hs&index=14',
  /* Practical Activities and Case Studies */
  16: 'https://www.youtube.com/watch?v=oLCwzUjARpI&list=PLSM54Mta-4Hs&index=15',
  /* Knowledge Assessment and Quiz */
  17: '',
  /* Employee Commitment and Acknowledgement */
  18: 'https://www.youtube.com/watch?v=XEyLthhxVFg&list=PLSM54Mta-4Hs&index=16',
};

const VIDEO_ID = /^[\w-]{11}$/;

/** The 11-character video ID in a YouTube link, or null when it is not one. */
export function parseYouTubeId(link: string): string | null {
  const value = link.trim();
  if (VIDEO_ID.test(value)) return value;
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
    const parts = url.pathname.split('/').filter(Boolean);
    let id: string | null | undefined = null;
    if (host === 'youtu.be') id = parts[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = ['embed', 'shorts', 'live', 'v'].includes(parts[0]) ? parts[1] : url.searchParams.get('v');
    }
    return id && VIDEO_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

function videoIdOf(name: string, link = ''): string | null {
  if (!link.trim()) return null;
  const id = parseYouTubeId(link);
  if (!id) console.warn(`${name}: "${link}" is not a YouTube video link.`);
  return id;
}

/** The topic's video ID, or null when it has no (valid) link. */
export function getTopicVideoId(topicNumber: number): string | null {
  return videoIdOf(`Topic ${topicNumber}`, CHAPTER_VIDEO_LINKS[topicNumber]);
}

/** The welcome video's ID, or null when it has no (valid) link. */
export function getWelcomeVideoId(): string | null {
  return videoIdOf('Welcome video', WELCOME_VIDEO_LINK);
}
