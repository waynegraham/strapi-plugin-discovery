import { HelpDialog, type HelpProps } from './HelpDialog';
import type { Label } from './Overview';

export function LabHelp({ label, locale, hybridAvailable }: HelpProps & { hybridAvailable: boolean }) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.labHelp.title')}>
    <p>{label('discovery.labHelp.start')}</p>
    <section>
      <h3>{label('discovery.labImport')}</h3>
      <p>{label('discovery.labHelp.import')}</p>
      <p>{label('discovery.labHelp.resume')}</p>
    </section>
    <section>
      <h3>{label('discovery.draftPreview')}</h3>
      <dl>
        <div><dt>{label('discovery.labTrial')}</dt><dd>{label('discovery.labHelp.trial')}</dd></div>
        <div><dt>{label('discovery.labDefault')}</dt><dd>{label('discovery.labHelp.defaults')}</dd></div>
        <div><dt>{label('discovery.labCustom')}</dt><dd>{label('discovery.labHelp.custom')}</dd></div>
        <div><dt>{label('discovery.labRevision')}</dt><dd>{label('discovery.labHelp.saved')}</dd></div>
      </dl>
    </section>
    <p className="preview">{label(hybridAvailable ? 'discovery.rankingHelp.modes' : 'discovery.labHelp.keyword')}</p>
  </HelpDialog>;
}

export function GradingHelp({ label, locale }: HelpProps) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.gradingHelp.title')}>
    <p>{label('discovery.gradingHelp.intro')}</p>
    <dl>
      {([0, 1, 2, 3] as const).map(grade => <div key={grade}>
        <dt>{grade} · {label(`discovery.grade${grade}`)}</dt>
        <dd>{label(`discovery.gradingHelp.grade${grade}`)}</dd>
      </div>)}
    </dl>
    <p className="preview">{label('discovery.gradingHelp.shuffle')}</p>
    <section>
      <h3>{label('discovery.gradingHelp.read')}</h3>
      <dl>
        <div><dt>{label('discovery.rank')}</dt><dd>{label('discovery.gradingHelp.rank')}</dd></div>
        <div><dt>{label('discovery.score')}</dt><dd>{label('discovery.gradingHelp.score')}</dd></div>
        <div><dt>{label('discovery.resultsHelp.labels')}</dt><dd>{label('discovery.gradingHelp.labels')}</dd></div>
        <div><dt>{label('discovery.gradingHelp.time')}</dt><dd>{label('discovery.gradingHelp.timing')}</dd></div>
      </dl>
    </section>
  </HelpDialog>;
}

export const metrics = ['ndcg10', 'mrr', 'recall20', 'zero'] as const;

export function MetricName({ label, metric }: { label: Label; metric: typeof metrics[number] }) {
  const name = label(`discovery.metric.${metric}`);
  return metric === 'ndcg10' || metric === 'mrr' ? <bdi dir="ltr">{name}</bdi> : <>{name}</>;
}

export function EvaluationHelp({ label, locale }: HelpProps) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.evaluationHelp.title')}>
    <p>{label('discovery.evaluationHelp.scope')}</p>
    <dl>
      {metrics.map(key => <div key={key}>
        <dt><MetricName label={label} metric={key} /></dt>
        <dd>{label(`discovery.evaluationHelp.${key}`)} <strong>{label(key === 'zero' ? 'discovery.lower' : 'discovery.higher')}</strong></dd>
      </div>)}
    </dl>
    <p className="preview">{label('discovery.evaluationHelp.missing')}</p>
    <section>
      <h3>{label('discovery.evaluationHelp.check')}</h3>
      <p>{label('discovery.evaluationHelp.fallback')}</p>
      <p>{label('discovery.evaluationHelp.export')}</p>
    </section>
  </HelpDialog>;
}
