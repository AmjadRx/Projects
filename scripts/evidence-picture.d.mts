/** Types for scripts/evidence-picture.mjs, so a test can compare it with the admin's converter. */
export declare const PHOTO_MAX_SIDE: number;
export declare const PHOTO_QUALITY: number;
export declare const DRAWING_MAX_COLORS: number;
export declare function looksLikeDrawing(data: Uint8Array): boolean;
export declare function toWebP(bytes: Buffer, format: string): Promise<{ bytes: Buffer; removed: string[] }>;
export declare function samePicture(stored: Buffer, next: Buffer): Promise<boolean>;
