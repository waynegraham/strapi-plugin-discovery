import { useId, useState, type ReactNode } from 'react';
import { Modal } from '@strapi/design-system';
import { Question } from '@strapi/icons';
import styled from 'styled-components';
import type { Label } from './Overview';

export type HelpProps = { label: Label; locale: 'en' | 'ar' };

export function HelpDialog({ label, locale, title, children }: HelpProps & { title: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return <Modal.Root open={open} onOpenChange={setOpen}>
    <Modal.Trigger aria-controls={open ? id : undefined}>
      <button className="helpTrigger" type="button" aria-label={label('discovery.help') + ' · ' + title}>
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
