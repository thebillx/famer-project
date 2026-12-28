type Glide = { to: number; at(time: number): number; leadAt(time: number): number };

// Two successive dampers ease into travel. Keep both positions when more input
// arrives so event frequency does not restart the acceleration. They are slow
// enough that the notches of a mouse wheel run together into one movement.
export function scrollGlide(visible: number, to: number, prior?: Glide): Glide {
  const start = performance.now();
  const forward = to > visible;
  const continuing = prior && (forward ? to >= prior.to && prior.to > visible : to <= prior.to && prior.to < visible);
  const from = continuing ? prior.at(start) : visible;
  const lead = continuing ? prior.leadAt(start) : from;
  const followMs = forward ? 260 : 200;
  const leadMs = forward ? 140 : 90;
  return {
    to,
    leadAt(time) {
      return to + (lead - to) * Math.exp(-Math.max(0, time - start) / leadMs);
    },
    at(time) {
      const elapsed = Math.max(0, time - start);
      if (elapsed === 0) return from;
      if (elapsed >= followMs * 7) return to;
      const follow = Math.exp(-elapsed / followMs);
      const position = to + (from - to) * follow;
      const catchUp = (follow - Math.exp(-elapsed / leadMs)) * leadMs / (followMs - leadMs);
      return position + (lead - to) * catchUp;
    },
  };
}
