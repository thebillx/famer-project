let saved: string | null = null;

/** Remember the field that was just saved, so its page starts the first measurement by itself. */
export const markNewField = (fieldId: string) => { saved = fieldId; };

/** True once, and only for the field that was just saved: opening any other field asks for nothing. */
export function takeNewField(fieldId: string): boolean {
  if (saved !== fieldId) return false;
  saved = null;
  return true;
}
