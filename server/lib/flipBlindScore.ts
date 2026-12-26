/** Grade one blind designer picture: what the AI read against what is really there. */
export type FlipBlindAnswer = { code: string; wall: string; offset: number; width: number; height: number; bottom: number; visible: boolean };
export type FlipBlindRead = { kind: string; label?: string | null; leftIn: number | null; widthIn: number | null };
export type FlipBlindScore = { right: number; total: number; extra: number; misses: string[] };

const LEFT_TO_RIGHT: Record<string, 1 | -1> = { top: 1, right: 1, bottom: -1, left: -1 };

function group(code: string): string | null {
  const text = code.toUpperCase();
  if (text.startsWith("HOOD")) return "hood";
  if (text.startsWith("FRIDGE")) return "refrigerator";
  if (text.startsWith("RANGE")) return "range";
  if (text.startsWith("DW")) return "dishwasher";
  if (text.startsWith("W")) return "upper";
  if (text.startsWith("T")) return "tall";
  if (/^(ERB|LS|BBC)/.test(text)) return "corner";
  return text.startsWith("B") ? "base" : null;
}
function readGroup(item: FlipBlindRead): string | null {
  if (item.kind === "wall_cabinet") return "upper";
  if (item.kind === "tall_cabinet") return "tall";
  if (item.kind === "base_cabinet") return /\b(?:ERB?|LSB?|BBC|BER)\d*|corner|easy.?reach|lazy.?susan/i.test(item.label ?? "") ? "corner" : "base";
  return ["hood", "refrigerator", "range", "dishwasher"].includes(item.kind) ? item.kind : null;
}

/** Longest run of matches in left-to-right order, so one miss does not shift the rest. */
function matches<A, B>(a: readonly A[], b: readonly B[], same: (x: A, y: B) => boolean): Array<[number, number]> {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) {
    table[i]![j] = same(a[i]!, b[j]!) ? 1 + table[i + 1]![j + 1]! : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  }
  const pairs: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (same(a[i]!, b[j]!) && table[i]![j] === 1 + table[i + 1]![j + 1]!) pairs.push([i++, j++]);
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1;
    else j += 1;
  }
  return pairs;
}

const isUpper = (name: string | null) => name === "upper" || name === "hood";

export function scoreFlipBlindPicture(answers: readonly FlipBlindAnswer[], readWalls: ReadonlyArray<readonly FlipBlindRead[]>): FlipBlindScore {
  const visible = answers.filter((answer) => answer.visible && group(answer.code));
  const walls = Array.from(new Set(visible.map((answer) => answer.wall)));
  const rows = walls.map((wall) => visible.filter((answer) => answer.wall === wall).sort((a, b) => (a.offset - b.offset) * (LEFT_TO_RIGHT[wall] ?? 1)));
  const reads = readWalls.map((items) => items.filter((item) => readGroup(item) && item.widthIn != null).sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0)));
  const compare = (row: readonly FlipBlindAnswer[], read: readonly FlipBlindRead[]) => {
    const good = new Set<FlipBlindAnswer>();
    const readAs = new Map<FlipBlindAnswer, FlipBlindRead>();
    let used = 0;
    for (const upper of [true, false]) {
      const a = row.filter((answer) => isUpper(group(answer.code)) === upper);
      const b = read.filter((item) => isUpper(readGroup(item)) === upper);
      const pairs = matches(a, b, (x, y) => group(x.code) === readGroup(y) && Math.abs(x.width - (y.widthIn ?? 0)) <= 0.5);
      used += pairs.length;
      for (const [index] of pairs) good.add(a[index]!);
      // Between two right answers, line up what is left so a miss can say what was read.
      const stops: Array<[number, number]> = [[-1, -1], ...pairs, [a.length, b.length]];
      for (let stop = 1; stop < stops.length; stop += 1) {
        const missed = a.slice(stops[stop - 1]![0] + 1, stops[stop]![0]);
        const wrong = b.slice(stops[stop - 1]![1] + 1, stops[stop]![1]);
        for (const answer of missed) {
          const at = wrong.findIndex((item) => readGroup(item) === group(answer.code));
          const [taken] = at >= 0 ? wrong.splice(at, 1) : missed.length === wrong.length ? wrong.splice(0, 1) : [];
          if (taken) readAs.set(answer, taken);
        }
      }
    }
    return { good, used, readAs };
  };
  // Give each real wall the read wall that fits it best; no read wall counts twice.
  const free = new Set(reads.map((_, index) => index));
  const right = new Set<FlipBlindAnswer>();
  const readAs = new Map<FlipBlindAnswer, FlipBlindRead>();
  let used = 0;
  for (const row of [...rows].sort((a, b) => b.length - a.length)) {
    let best: { index: number; result: ReturnType<typeof compare> } | null = null;
    for (const index of Array.from(free)) {
      const result = compare(row, reads[index]!);
      if (!best || result.good.size > best.result.good.size) best = { index, result };
    }
    if (!best) continue;
    free.delete(best.index);
    used += best.result.used;
    best.result.good.forEach((answer) => right.add(answer));
    best.result.readAs.forEach((item, answer) => readAs.set(answer, item));
  }
  // A cabinet that is only partly in the picture may be read too; that is not an error.
  const partlyShown = answers.filter((answer) => !answer.visible).length;
  const readCount = reads.reduce((sum, items) => sum + items.length, 0);
  return {
    right: right.size,
    total: visible.length,
    extra: Math.max(0, readCount - used - partlyShown - (visible.length - right.size)),
    misses: visible.filter((answer) => !right.has(answer)).map((answer) => {
      const seen = readAs.get(answer);
      const said = seen ? `read as ${readGroup(seen)} ${Math.round((seen.widthIn ?? 0) * 8) / 8} in` : "not seen";
      return `${answer.wall} wall ${answer.code} (${answer.width} in), ${said}`;
    }),
  };
}
