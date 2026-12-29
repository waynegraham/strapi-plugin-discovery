import { HelpDialog, type HelpProps } from './HelpDialog';
import type { Label } from './Overview';

type Key = Parameters<Label>[0];

function Guide({ label, locale, title, intro, rows, note }: HelpProps & {
  title: Key; intro: Key; rows: [Key, Key][]; note: Key;
}) {
  return <HelpDialog label={label} locale={locale} title={label(title)}>
    <p>{label(intro)}</p>
    <dl>
      {rows.map(([term, definition]) => <div key={term}>
        <dt>{label(term)}</dt><dd>{label(definition)}</dd>
      </div>)}
    </dl>
    <p className="preview">{label(note)}</p>
  </HelpDialog>;
}

export function ReleasesHelp(props: HelpProps) {
  return <Guide {...props} title="discovery.releasesHelp.title" intro="discovery.releasesHelp.intro"
    rows={[
      ['discovery.releaseFilter.saved', 'discovery.releasesHelp.saved'],
      ['discovery.releaseFilter.submitted', 'discovery.releasesHelp.submitted'],
      ['discovery.releaseFilter.history', 'discovery.releasesHelp.history'],
    ]} note="discovery.releasesHelp.share" />;
}

export function ReviewHelp({ local, ...props }: HelpProps & { local: boolean }) {
  return <Guide {...props} title="discovery.reviewHelp.title" intro="discovery.reviewHelp.intro"
    rows={[
      ['discovery.releaseBase', 'discovery.reviewHelp.base'],
      ['discovery.healthBuilds', local ? 'discovery.reviewHelp.localBuild' : 'discovery.reviewHelp.build'],
      ['discovery.releaseReviewRollback', 'discovery.reviewHelp.rollback'],
    ]} note={local ? 'discovery.localScope' : 'discovery.reviewHelp.decision'} />;
}

export function HealthHelp({ disabled, ...props }: HelpProps & { disabled: boolean }) {
  return <Guide {...props} title="discovery.healthHelp.title"
    intro={disabled ? 'discovery.healthDisabled' : 'discovery.healthHelp.intro'}
    rows={[
      ['discovery.healthDrift', 'discovery.healthHelp.drift'],
      ['discovery.healthBeat', 'discovery.healthHelp.beat'],
      ['discovery.healthFailed', 'discovery.healthHelp.failed'],
      ['discovery.healthBuilds', 'discovery.healthHelp.build'],
    ]} note="discovery.healthHelp.refresh" />;
}

export function TrafficHelp(props: HelpProps) {
  return <Guide {...props} title="discovery.trafficHelp.title" intro="discovery.trafficHelp.intro"
    rows={[
      ['discovery.healthTime', 'discovery.trafficHelp.time'],
      ['discovery.healthErrors', 'discovery.trafficHelp.errors'],
      ['discovery.healthEmpty', 'discovery.trafficHelp.empty'],
      ['discovery.healthFallback', 'discovery.trafficHelp.fallback'],
      ['discovery.healthRestart', 'discovery.trafficHelp.restart'],
    ]} note="discovery.trafficHelp.trends" />;
}
