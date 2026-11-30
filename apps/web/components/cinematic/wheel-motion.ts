// Fine wheel input already contains its own intermediate positions. A sparse
// notch gets a longer transition; frequent packets stay close to the hand.
export function wheelDuration(pixels: number, intervalMs: number) {
  return Math.min(200, Math.abs(pixels) * 1.6, Math.max(16, intervalMs * 2));
}

export function wheelGlide(from: number, to: number, duration: number) {
  const start = performance.now();
  return {
    to,
    at(time: number) {
      const t = Math.max(0, (time - start) / duration);
      if (t >= 1) return to;
      return to - (to - from) * (1 - t) ** 2;
    },
  };
}
