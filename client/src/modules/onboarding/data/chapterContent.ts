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

/** One quiz with the questions of the given topics. */
export function getAssessmentForTopics(
  chapterNumber: number,
  topics: number[],
): LearnerAssessment | null {
  const banks = topics
    .map((topic) => getLearnerAssessment(topic))
    .filter((bank): bank is LearnerAssessment => bank !== null);
  if (banks.length === 0) return null;
  return {
    chapterNumber,
    instructions: banks[0].instructions,
    questions: banks
      .flatMap((bank) => bank.questions)
      .map((question, index) => ({
        ...question,
        number: index + 1,
        prompt: renumber(question.prompt),
        options: question.options.map((option) => ({ ...option, text: renumber(option.text) })),
      })),
  };
}
