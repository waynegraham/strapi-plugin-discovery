import { useId, useState, type ReactNode } from 'react';
import { Modal } from '@strapi/design-system';
import { Question } from '@strapi/icons';
import styled from 'styled-components';
import type { Label } from './Overview';

export const ruleTypes = ['equivalent', 'related', 'alias', 'historical'] as const;
export const groupViews = ['published', 'active', 'pending', 'draft'] as const;
type Props = { label: Label; locale: 'en' | 'ar' };

function HelpDialog({ label, locale, title, children }: Props & { title: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return <Modal.Root open={open} onOpenChange={setOpen}>
    <Modal.Trigger aria-controls={open ? id : undefined}>
      <button className="vocabularyHelp" type="button" aria-label={label('discovery.help') + ' · ' + title}>
        <Question aria-hidden />{label('discovery.help')}
      </button>
    </Modal.Trigger>
    <Modal.Content asChild>
      {/* Omit the default description on the element so readers can navigate the headings and examples. */}
      <div id={id} lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} aria-describedby={undefined}
        style={{ maxWidth: 640 }}>
        <Modal.Header closeLabel={label('discovery.close')}>
          <Modal.Title>{title}</Modal.Title>
        </Modal.Header>
        <Guide tabIndex={0}>{children}</Guide>
      </div>
    </Modal.Content>
  </Modal.Root>;
}

export function RuleHelp({ label, locale, canCreateGroups }: Props & { canCreateGroups: boolean }) {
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

export function GroupHelp({ label, locale }: Props) {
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

const Guide = styled.div`
  overflow:auto;overscroll-behavior:contain;padding:20px;line-height:1.55;font-size:14px;
  color:${({ theme }) => theme.colors.neutral800};
  &:focus-visible {outline:2px solid ${({ theme }) => theme.colors.primary600};outline-offset:-3px}
  section {margin-block:18px}
  h3,dt {font-weight:600}
  h3 {font-size:16px;margin-bottom:4px}
  .terms {display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
  bdi,.preview {background:${({ theme }) => theme.colors.neutral100};border-radius:6px;padding:4px 10px}
  dl > div {display:grid;grid-template-columns:140px 1fr;gap:8px;padding-block:9px}
  dl > div + div {border-top:1px solid ${({ theme }) => theme.colors.neutral150}}
  .preview {padding:12px}
  @media (max-width:560px) {
    dl > div {grid-template-columns:1fr;gap:2px}
  }
`;
