/** "แปลง A02" for a bare name, but no "แปลง แปลง…" when the name already says แปลง. */
export function fieldTitle(name: string): string {
  const trimmed = name.trim();
  return trimmed.startsWith("แปลง") ? trimmed : `แปลง ${trimmed}`;
}
