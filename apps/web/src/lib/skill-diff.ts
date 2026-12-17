export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string };

/** A line diff of two texts, for the review of a marketplace update: the lines only one side has, in order. */
export function lineDiff(before: string, after: string, context = 2): DiffLine[] {
  const a = before.split('\n'), b = after.split('\n');
  // Very long files are shown as removed and added, which is correct if not minimal.
  if (a.length * b.length > 250_000) return [...a.map(text => ({ kind: 'del' as const, text })), ...b.map(text => ({ kind: 'add' as const, text }))];
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const lines: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { lines.push({ kind: 'same', text: a[i]! }); i++; j++; }
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) lines.push({ kind: 'del', text: a[i++]! });
    else lines.push({ kind: 'add', text: b[j++]! });
  }
  while (i < a.length) lines.push({ kind: 'del', text: a[i++]! });
  while (j < b.length) lines.push({ kind: 'add', text: b[j++]! });
  // Keep only the changes with a little context around them.
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, index) => { if (line.kind !== 'same') for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) keep[k] = true; });
  return lines.filter((_, index) => keep[index]);
}

/** "2 hours ago" for a past time in milliseconds. */
export function agoText(at: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return 'just now';
  const units: [number, string][] = [[86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [size, name] of units) if (seconds >= size) { const n = Math.floor(seconds / size); return `${n} ${name}${n === 1 ? '' : 's'} ago`; }
  return 'just now';
}
