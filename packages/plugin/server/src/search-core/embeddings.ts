import { createHash } from 'node:crypto';
import { z } from 'zod';
import manifest from '../../../../../inference/model.json';

export const model = Object.freeze(manifest);
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
// Shared flat, ASCII manifest. Key order must agree with inference/encoder.py.
export const fingerprint = sha256(JSON.stringify(model, Object.keys(model).sort()));
export const batchLimit = 4;
export const byteLimit = 131072;

export type Prepared = {
  kind: 'query' | 'passage'; text: string; digest: string; templateTruncated: boolean;
};

function prepare(kind: Prepared['kind'], text: string, templateTruncated: boolean): Prepared {
  if (!text || /[\uD800-\uDFFF]/u.test(text) || Buffer.byteLength(text) > 32768)
    throw new Error('Invalid embedding text');
  return { kind, text, digest: sha256(JSON.stringify([fingerprint, kind, text])), templateTruncated };
}

export function queryText(value: unknown) {
  const query = z.string().max(256).trim().min(1).safeParse(value);
  if (!query.success) throw new Error('Invalid embedding query');
  return prepare('query', query.data, false);
}

// Keep source spelling, combining marks and word order. Do not truncate a surrogate pair.
export function passageText(title: string, subjects: string[], description?: string) {
  let truncated = false;
  function clip(text: string, bound: number) {
    let end = 0;
    for (const char of text) {
      if (!bound--) { truncated = true; break; }
      end += char.length;
    }
    return text.slice(0, end);
  }
  const unique = [...new Set(subjects.map(text => text.trim()).filter(Boolean))].sort();
  if (unique.length > model.maxSubjects) truncated = true;
  const parts = [
    clip(title.trim(), model.titleChars),
    unique.slice(0, model.maxSubjects).map(term => clip(term, model.subjectChars)).join('; '),
    clip(description?.trim() ?? '', model.descriptionChars),
  ];
  return prepare('passage', parts.filter(Boolean).join('\n'), truncated);
}

export const vector = z.array(z.number()).length(model.dimensions).refine(values =>
  Math.abs(Math.hypot(...values) - 1) < 0.0001);
const numeric = z.strictObject({
  inputTokens: z.int().positive().max(byteLimit), usedTokens: z.int().positive(), truncated: z.boolean(), vector,
});
function counts(result: z.infer<typeof numeric>) {
  return result.usedTokens === Math.min(result.inputTokens, model.maxTokens) &&
    result.truncated === (result.usedTokens < result.inputTokens);
}
const item = numeric.extend({ position: z.int().nonnegative() }).refine(counts);
const response = z.strictObject({
  fingerprint: z.literal(fingerprint), items: z.array(item).min(1).max(batchLimit),
});

// Persist only the numerical result and token counts. Template clipping is
// specific to the original Work even when two clipped passages are identical.
export const cachedResult = numeric.refine(counts);

export function decode(value: unknown, inputs: Prepared[]) {
  const parsed = response.safeParse(value);
  if (!parsed.success || parsed.data.items.length !== inputs.length ||
    parsed.data.items.some((result, index) => result.position !== index))
    throw new Error('Invalid embedding response');
  return parsed.data.items.map(({ vector, inputTokens, usedTokens, truncated }, i) => ({
    fingerprint, digest: inputs[i].digest, templateTruncated: inputs[i].templateTruncated,
    vector, inputTokens, usedTokens, truncated,
  }));
}
