/** Types for scripts/evidence-words.mjs, so the tests can import it under strict TypeScript. */

export interface PlacedWords {
  where: string;
  pieces: string[];
}

export declare function isDocument(name: string): boolean;
export declare function wordsOfDocument(bytes: Buffer, name: string): Promise<{ words: PlacedWords[]; unread: string[] } | null>;
