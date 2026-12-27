// Both development and sealed evaluation use the same grade thresholds and cutoffs.
const dcg = (scores: number[]) => scores.slice(0, 10).reduce(
  (sum, score, i) => sum + (2 ** score - 1) / Math.log2(i + 2), 0);
export function measure(ids: string[], labels: Map<string, number>) {
  const all = [...labels.values()];
  const ideal = dcg(all.sort((a, b) => b - a));
  const relevant = all.filter(g => g >= 2).length;
  const scores = ids.map(id => labels.get(id) ?? 0);
  const first = scores.findIndex(g => g >= 2);
  return {
    ndcg10: ideal ? dcg(scores) / ideal : 0,
    mrr: first < 0 ? 0 : 1 / (first + 1),
    recall20: relevant ? scores.filter(g => g >= 2).length / relevant : 0,
    zero: Number(ids.length === 0),
  };
}
