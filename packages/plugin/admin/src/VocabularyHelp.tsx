import { HelpDialog, type HelpProps } from './HelpDialog';

export const ruleTypes = ['equivalent', 'related', 'alias', 'historical'] as const;
export const groupViews = ['published', 'active', 'pending', 'draft'] as const;

export function RuleHelp({ label, locale, canCreateGroups }: HelpProps & { canCreateGroups: boolean }) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.ruleHelp.title')}>
    <p>{label('discovery.ruleHelp.intro')}</p>
    <section>
      <h3>{label('discovery.termGroups')}</h3>
      <p>{label('discovery.ruleHelp.groups')} {canCreateGroups && label('discovery.ruleHelp.manage')}</p>
      <div className="terms">
        <bdi dir="ltr" lang="en">Mecca</bdi>
        <bdi dir="ltr" lang="en">Makkah</bdi>
        <bdi dir="rtl" lang="ar">مكة</bdi>
      </div>
    </section>
    <section>
      <h3>{label('discovery.ruleHelp.when')}</h3>
      <p>{label('discovery.ruleHelp.settings')}</p>
      <dl>
        {ruleTypes.map(type =>
          <div key={type}>
            <dt>{label(`discovery.${type}`)}</dt>
            <dd>{label(`discovery.ruleHelp.${type}`)}</dd>
          </div>)}
      </dl>
    </section>
    <p className="preview">{label('discovery.ruleHelp.preview')}</p>
  </HelpDialog>;
}

export function GroupHelp({ label, locale }: HelpProps) {
  const changes = ['added', 'updated', 'removed'] as const;
  const describe = (key: typeof groupViews[number] | typeof changes[number]) =>
    <div key={key}>
      <dt>{label(`discovery.groups.${key}`)}</dt>
      <dd>{label(`discovery.groupHelp.${key}`)}</dd>
    </div>;
  return <HelpDialog label={label} locale={locale} title={label('discovery.groupHelp.title')}>
    <p>{label('discovery.groupHelp.intro')}</p>
    <dl>{groupViews.map(describe)}</dl>
    <section>
      <h3>{label('discovery.groupHelp.changes')}</h3>
      <dl>{changes.map(describe)}</dl>
    </section>
    <section>
      <h3>{label('discovery.groupHelp.apply')}</h3>
      <p>{label('discovery.groupHelp.load')}</p>
    </section>
    <p className="preview">{label('discovery.groupHelp.release')}</p>
  </HelpDialog>;
}
