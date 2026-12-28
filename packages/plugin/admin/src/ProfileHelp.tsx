import { HelpDialog, type HelpProps } from './HelpDialog';

export function BoostHelp({ label, locale }: HelpProps) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.boostHelp.title')}>
    <p>{label('discovery.boostHelp.intro')}</p>
    <dl>
      <div>
        <dt>{label('discovery.boost.exactTitle')}</dt>
        <dd>{label('discovery.boostHelp.whole')}
          <div className="terms">
            <bdi lang="en" dir="ltr">Gold vessel</bdi>
            <bdi lang="ar" dir="rtl">إناء ذهبي</bdi>
          </div>
        </dd>
      </div>
      <div>
        <dt>{label('discovery.boost.title')}</dt>
        <dd>{label('discovery.boostHelp.words')}
          <div className="terms">
            <bdi lang="en" dir="ltr">vessel</bdi>
            <bdi lang="ar" dir="rtl">إناء</bdi>
          </div>
        </dd>
      </div>
      <div><dt>{label('discovery.boostHelp.groups')}</dt><dd>{label('discovery.boostHelp.defaults')}</dd></div>
      <div><dt>{label('discovery.addBoost')}</dt><dd>{label('discovery.boostHelp.individual')}</dd></div>
      <div>
        <dt>{label('discovery.alias')}</dt>
        <dd>{label('discovery.boostHelp.alias')}
          <div className="terms"><bdi dir="ltr">4 × 0.5 = 2</bdi></div>
        </dd>
      </div>
    </dl>
    <p className="preview">{label('discovery.boostHelp.identifier')}</p>
  </HelpDialog>;
}

export function RankingHelp({ label, locale, hybridAvailable }: HelpProps & { hybridAvailable: boolean }) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.rankingSettings')}>
    <dl>
      <div><dt>{label('discovery.languagePreference')}</dt><dd>{label('discovery.rankingHelp.language')}</dd></div>
      <div><dt>{label('discovery.candidateLimit')}</dt><dd>{label('discovery.rankingHelp.limit')}</dd></div>
      <div><dt>{label('discovery.rankingMode')}</dt><dd>{label('discovery.rankingHelp.modes')}</dd></div>
    </dl>
    {hybridAvailable && <section>
      <h3>{label('discovery.fusionPreset')}</h3>
      <dl>
        {(['precise', 'balanced', 'discovery', 'custom'] as const).map(key =>
          <div key={key}>
            <dt>{label(`discovery.preset.${key}`)}</dt>
            <dd>{label(`discovery.rankingHelp.${key}`)}</dd>
          </div>)}
      </dl>
    </section>}
    <p className="preview">{label(hybridAvailable ? 'discovery.futureFusion' : 'discovery.rankingHelp.keywordOnly')}</p>
  </HelpDialog>;
}

export function ResultsHelp({ label, locale, judge, canSave }: HelpProps & { judge?: boolean; canSave: boolean }) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.resultsHelp.title')}>
    <p>{label('discovery.resultsHelp.intro')}</p>
    <dl>
      <div><dt>{label('discovery.score')}</dt><dd>{label('discovery.resultsHelp.score')}</dd></div>
      <div>
        <dt>{label('discovery.resultsHelp.labels')}</dt>
        <dd>{label('discovery.resultsHelp.boost')}
          <div className="terms"><bdi dir="ltr" lang="en">Title EN ×8</bdi></div>
        </dd>
      </div>
      <div><dt>{label('discovery.openLab')}</dt>
        <dd>{label(judge ? 'discovery.resultsHelp.compare' : 'discovery.resultsHelp.permission')}</dd>
      </div>
    </dl>
    <p className="preview">{label(canSave ? 'discovery.resultsHelp.save' : 'discovery.resultsHelp.preview')}</p>
  </HelpDialog>;
}
