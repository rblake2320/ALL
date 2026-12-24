/**
 * Who may open Arcade Fight (docs/CORE_CONCEPT.md rule 4): profiles of 15 and over, against the computer only. A child
 * profile, an unanswered age question and a missing or broken profile are all refused.
 */
export function arcadeAllowedFor(bracket: unknown): boolean {
  return bracket === 'teen' || bracket === 'adult';
}
