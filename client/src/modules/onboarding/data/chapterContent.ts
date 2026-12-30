import type { HandbookBlock } from '../types/training.types';
import type { LearnerAssessment } from './assessmentBank';
import { getLearnerAssessment } from './assessmentBank';
import type { LearnerHandbookDocument } from './handbookContent';
import { getHandbookContent } from './handbookContent';
import {
  getChapterEntry,
  getChapterOfTopic,
  getTopicTitle,
  LEARNING_CHAPTERS,
} from './chapterCatalog';

/**
 * Builds the chapters employees see from the original handbook topics, and gives
 * sections, and any "Section 14.2" or "Chapter 3" in the text, their new numbers.
 */

const NUMBERED_HEADING = /^(\d+\.\d+)\s+/;

/** Original section number to new one, e.g. "4.1" to "2.4". */
const SECTION_NUMBERS = new Map<string, string>();
for (const chapter of LEARNING_CHAPTERS) {
  let count = 0;
  for (const topic of chapter.topics) {
    for (const section of getHandbookContent(topic)?.sections ?? []) {
      const original = section.heading.match(NUMBERED_HEADING)?.[1];
      if (original) SECTION_NUMBERS.set(original, `${chapter.chapterNumber}.${(count += 1)}`);
    }
  }
}

function renumber(text: string): string {
  return text
    .replace(/\bSection (\d+\.\d+)/g, (match, number: string) => {
      const next = SECTION_NUMBERS.get(number);
      return next ? `Section ${next}` : match;
    })
    .replace(/\bChapter (\d+)\b/g, (match, number: string) => {
      const chapter = getChapterOfTopic(Number(number));
      if (!chapter) return match;
      return `Chapter ${chapter.chapterNumber}, Part ${chapter.topics.indexOf(Number(number)) + 1}`;
    });
}

function renumberBlock(block: HandbookBlock): HandbookBlock {
  if (block.type === 'table') {
    return { ...block, rows: block.rows.map((row) => row.map(renumber)) };
  }
  return { ...block, text: renumber(block.text) };
}

export interface ChapterPart {
  /** Original topic number: its video, questions and progress are kept under it. */
  topic: number;
  title: string;
  document: LearnerHandbookDocument;
}

const partsCache = new Map<number, ChapterPart[]>();

/** The parts of a chapter in reading order; the reference resource is a single part. */
export function getChapterParts(chapterNumber: number): ChapterPart[] {
  const cached = partsCache.get(chapterNumber);
  if (cached) return cached;
  const parts = (getChapterEntry(chapterNumber)?.topics ?? []).flatMap((topic) => {
    const document = getHandbookContent(topic);
    if (!document) return [];
    return [
      {
        topic,
        title: getTopicTitle(topic),
        document: {
          ...document,
          sections: document.sections.map((section) => ({
            ...section,
            heading: section.heading.replace(
              NUMBERED_HEADING,
              (match, number: string) => `${SECTION_NUMBERS.get(number) ?? match.trim()} `,
            ),
            blocks: section.blocks.map(renumberBlock),
          })),
          takeaways: document.takeaways.map(renumber),
        },
      },
    ];
  });
  partsCache.set(chapterNumber, parts);
  return parts;
}

/** The most questions a chapter quiz asks. */
const MAX_CHAPTER_QUESTIONS = 7;
/** The most questions the final quiz asks. Keep FINAL_ASSESSMENT_QUESTIONS on the server the same. */
const MAX_FINAL_QUESTIONS = 15;

/**
 * Each topic's questions, most useful first (question 4 of topic 1 is "q-1-4"). A quiz
 * takes them from the front, evenly across its topics, so the last ones are only asked
 * when few topics are left. Reorder a list to change which questions are asked.
 */
const QUESTION_PRIORITY: Record<number, number[]> = {
  1: [3, 4, 2, 1],
  2: [4, 2, 1, 3],
  3: [4, 3, 2, 5, 1],
  4: [1, 4, 3, 2, 5],
  5: [1, 2, 3, 4, 5],
  6: [4, 5, 1, 3, 2],
  7: [1, 4, 2, 5, 3],
  8: [2, 1, 4, 3, 5],
  9: [4, 3, 2, 5, 1],
  10: [4, 3, 1, 5, 2],
  11: [1, 2, 4, 5, 3],
  12: [1, 5, 4, 3, 2],
  13: [4, 1, 3, 5, 2],
  14: [3, 2, 4, 5, 1],
  15: [4, 2, 1, 5, 3],
  16: [2, 5, 3, 1, 4],
  18: [2, 3, 1],
  21: [2, 3, 4, 8, 9, 10, 11, 12, 13, 16, 15, 7, 5, 14, 18, 6, 20, 1, 17, 19],
};

/** The question IDs a quiz on these topics asks: always the same ones, so grading agrees. */
function pickQuestions(topics: number[], limit: number): Set<string> {
  const picked = new Set<string>();
  const rounds = Math.max(...topics.map((topic) => QUESTION_PRIORITY[topic]?.length ?? 0));
  for (let round = 0; round < rounds; round += 1) {
    for (const topic of topics) {
      const number = QUESTION_PRIORITY[topic]?.[round];
      if (number && picked.size < limit) picked.add(`q-${topic}-${number}`);
    }
  }
  return picked;
}

/** One quiz about the given topics. */
export function getAssessmentForTopics(
  chapterNumber: number,
  topics: number[],
): LearnerAssessment | null {
  const banks = topics
    .map((topic) => getLearnerAssessment(topic))
    .filter((bank): bank is LearnerAssessment => bank !== null);
  if (banks.length === 0) return null;
  const isFinal = getChapterEntry(chapterNumber)?.kind === 'final_assessment';
  const picked = pickQuestions(topics, isFinal ? MAX_FINAL_QUESTIONS : MAX_CHAPTER_QUESTIONS);
  return {
    chapterNumber,
    instructions: banks[0].instructions,
    questions: banks
      .flatMap((bank) => bank.questions)
      .filter((question) => picked.has(question.id))
      .map((question, index) => ({
        ...question,
        number: index + 1,
        prompt: renumber(question.prompt),
        options: question.options.map((option) => ({ ...option, text: renumber(option.text) })),
      })),
  };
}
