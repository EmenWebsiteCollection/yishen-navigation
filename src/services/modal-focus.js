export function nextFocusIndex(current, total, shiftKey) {
  if (total <= 0) return -1;
  if (current < 0) return shiftKey ? total - 1 : 0;
  return (current + (shiftKey ? -1 : 1) + total) % total;
}
