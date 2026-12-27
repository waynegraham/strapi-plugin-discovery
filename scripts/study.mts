import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';

const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/);
const code = z.string().trim().min(1).max(255);
const grades = z.int().min(0).max(3);
const unique = (values: string[]) => new Set(values).size === values.length;
const order = z.array(code).max(20).refine(unique);
const text = z.string().trim().min(1).max(512);
const work = z.strictObject({ iabCode: code, titleEn: text.nullable(), titleAr: text.nullable() })
  .refine(w => w.titleEn || w.titleAr);
export const identity = z.strictObject({ corpusVersion: key, querySetVersion: key, activeId: key, draftId: key, release: key });
const tasks = ['known', 'morphology', 'spelling', 'mixed', 'cross', 'thematic'] as const;
export const row = z.strictObject({
  id: key, family: key, query: text.max(256), task: z.enum(tasks),
  language: z.enum(['en', 'ar', 'mixed']), split: z.enum(['dev', 'blind']),
  direction: z.enum(['ar-en', 'en-ar']).optional(), expected: code.optional(),
  active: order, draft: order, fallback: z.boolean(),
});
export type Row = z.infer<typeof row>;

// The ranking file stays with the coordinator. No public or Search Lab route reads it.
export const study = identity.extend({
  works: z.array(work).min(1), rows: z.array(row).length(240),
}).refine(({ works, rows, activeId, draftId }) => {
  const available = new Set(works.map(w => w.iabCode));
  if (activeId === draftId || available.size !== works.length || !unique(rows.map(q => q.id))) return false;
  const families = new Map<string, string>();
  const texts = new Set<string>();
  for (const q of rows) {
    const normalized = q.query.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase();
    if (texts.has(normalized) || (families.has(q.family) && families.get(q.family) !== q.split)) return false;
    families.set(q.family, q.split);
    texts.add(normalized);
    if (q.task === 'known' && !q.expected) return false;
    if ((q.task === 'cross') !== !!q.direction || (q.direction && !q.direction.startsWith(q.language + '-'))) return false;
    if (q.task === 'mixed' && q.language !== 'mixed') return false;
    if (q.task === 'spelling' && q.language !== 'en') return false;
    if (q.task === 'morphology' && q.language !== 'ar') return false;
    if (q.expected && !available.has(q.expected)) return false;
    if ([...q.active, ...q.draft].some(id => !available.has(id))) return false;
  }
  for (const task of tasks) {
    const group = rows.filter(q => q.task === task);
    if (group.length !== 40 || group.filter(q => q.split === 'blind').length !== 10) return false;
  }
  const cross = rows.filter(q => q.direction === 'ar-en');
  return cross.length === 20 && cross.filter(q => q.split === 'blind').length === 5;
});
export type Study = z.infer<typeof study>;
export const pool = (q: Row) => [...new Set([...q.active, ...q.draft, ...(q.expected ? [q.expected] : [])])];

function shuffled<T>(values: T[]) {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const candidate = z.strictObject({
  token: z.uuid(), identifier: code.optional(), titleEn: text.nullable(), titleAr: text.nullable(),
  grade: grades.nullable(),
});
const ballot = z.strictObject({
  batch: z.uuid(), reviewer: key, prompts: z.array(z.strictObject({
    token: z.uuid(), query: text, candidates: z.array(candidate).max(41),
  })).length(60),
});
const resolution = z.strictObject({ id: key, document: code, grade: grades, note: text });
export type Labels = Map<string, Map<string, number>>;

export function prepare(input: unknown) {
  const frozen = study.parse(input);
  const works = new Map(frozen.works.map(w => [w.iabCode, w]));
  const secret = frozen.rows.filter(q => q.split === 'blind').map(q => ({
    id: q.id, token: randomUUID(), candidates: pool(q).map(document => ({ document, token: randomUUID() })),
  }));
  const batch = randomUUID();
  const packet = () => ({ batch, reviewer: '', prompts: shuffled(secret).map(prompt => {
    const q = frozen.rows.find(q => q.id === prompt.id)!;
    return { token: prompt.token, query: q.query,
      candidates: shuffled(prompt.candidates).map(({ token, document }) => {
        const { titleEn, titleAr } = works.get(document)!;
        return { token, ...(q.task === 'known' && { identifier: document }), titleEn, titleAr, grade: null };
      }) };
  }) });
  return { coordinator: { batch, frozen, secret }, a: packet(), b: packet() };
}

const coordinator = z.strictObject({
  batch: z.uuid(), frozen: study,
  secret: z.array(z.strictObject({ id: key, token: z.uuid(),
    candidates: z.array(z.strictObject({ document: code, token: z.uuid() })).max(41),
  })).length(60),
});

export function adjudicate(master: unknown, left: unknown, right: unknown, decisions: unknown = []) {
  const { batch, frozen, secret } = coordinator.parse(master);
  const a = ballot.parse(left), b = ballot.parse(right);
  const resolutions = z.array(resolution).parse(decisions);
  if (a.reviewer.toLowerCase() === b.reviewer.toLowerCase() || a.batch !== batch || b.batch !== batch)
    throw new Error('Expected distinct reviewers and matching packets');
  const labels: Labels = new Map();
  const unresolved = [];
  let missing = 0, disagreements = 0, resolved = 0;
  const blind = frozen.rows.filter(q => q.split === 'blind');
  const works = new Map(frozen.works.map(w => [w.iabCode, w]));
  for (const q of blind) {
    const entry = secret.find(s => s.id === q.id);
    if (!entry || !unique(entry.candidates.map(c => c.token))) throw new Error('Invalid key');
    const documents = pool(q);
    if (entry.candidates.length !== documents.length) throw new Error('Pool changed');
    const prompts = [a, b].map(file => {
      const prompt = file.prompts.find(p => p.token === entry.token);
      if (prompt?.query !== q.query || prompt.candidates.length !== documents.length)
        throw new Error('Prompt changed');
      return prompt;
    });
    const grades = new Map<string, number>();
    for (const document of documents) {
      const { titleEn, titleAr } = works.get(document)!;
      const token = entry.candidates.find(c => c.document === document)?.token;
      const [first, second] = prompts.map(prompt => {
        const answer = prompt.candidates.find(c => c.token === token);
        if (!answer || answer.titleEn !== titleEn || answer.titleAr !== titleAr ||
            answer.identifier !== (q.task === 'known' ? document : undefined)) throw new Error('Candidate changed');
        return answer.grade;
      });
      if (first === null || second === null) { missing++; continue; }
      if (Math.abs(first - second) < 2) {
        grades.set(document, Math.min(first, second));
        continue;
      }
      disagreements++;
      const decision = resolutions.find(d => d.id === q.id && d.document === document);
      if (!decision) unresolved.push({ id: q.id, document, first, second });
      else {
        grades.set(document, decision.grade);
        resolved++;
      }
    }
    labels.set(q.id, grades);
  }
  if (resolved !== resolutions.length) throw new Error('Unexpected or duplicate adjudication');
  return { frozen, missing, disagreements, unresolved,
    labels: missing || unresolved.length ? null : labels };
}
