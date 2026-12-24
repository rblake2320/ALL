/** Why a player's model could not be used. Each code has its own plain-language text (`ownChar.error.<code>` in src/i18n/en.ts). */
export const IMPORT_ERRORS = [
  'notGlb', 'tooBig', 'damaged', 'external', 'compressed', 'noMesh', 'noSkeleton', 'missingBones', 'notHuman',
  'tooDetailed', 'tooManyMaterials', 'picture', 'storageFull', 'storage', 'limit', 'notReady', 'cancelled',
] as const;
export type ImportErrorCode = (typeof IMPORT_ERRORS)[number];

export class ImportError extends Error {
  constructor(
    readonly code: ImportErrorCode,
    /** Technical detail for the console and the tests; never shown to the player. */
    readonly detail = '',
    /** Body parts that were not found (code 'missingBones'): keys of `ownChar.part.<key>`. */
    readonly parts: readonly string[] = [],
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ImportError';
  }
}
