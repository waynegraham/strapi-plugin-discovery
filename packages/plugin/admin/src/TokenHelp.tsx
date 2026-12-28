import { HelpDialog, type HelpProps } from './HelpDialog';

const examples = [
  ['exact', 'Books Musée', 'أَوْقَاف الكتب'],
  ['normalized', 'Books → books', 'أَوْقَاف ← اوقاف'],
  ['folded', 'Qurʾān → quran', 'Musée → musee'],
  ['stemmed', 'books → book', 'الكتب ← كتب'],
] as const;

export function TokenHelp({ label, locale }: HelpProps) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.tokenHelp.title')}>
    <p>{label('discovery.tokenHelp.intro')}</p>
    <dl>
      {examples.map(([kind, first, second]) => <div key={kind}>
        <dt>{label(`discovery.${kind}`)}</dt>
        <dd>
          {label(`discovery.tokenHelp.${kind}`)}
          <div className="terms">
            <bdi lang="en" dir="ltr">{first}</bdi>
            <bdi lang={kind === 'folded' ? 'en' : 'ar'} dir={kind === 'folded' ? 'ltr' : 'rtl'}>{second}</bdi>
          </div>
        </dd>
      </div>)}
    </dl>
    <section>
      <h3>{label('discovery.tokenHelp.positions')}</h3>
      <p>{label('discovery.tokenHelp.order')}</p>
      <div className="terms">
        <bdi lang="en" dir="ltr">#0 · Books</bdi>
        <bdi lang="en" dir="ltr">#1 · Musée</bdi>
      </div>
    </section>
    <p className="preview">{label('discovery.tokenHelp.preview')}</p>
  </HelpDialog>;
}
