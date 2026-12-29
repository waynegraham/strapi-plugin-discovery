import { useEffect, useRef, useState } from 'react';
import { Button, Dialog } from '@strapi/design-system';
import { useBlocker } from 'react-router-dom';
import type { Label } from './Overview';

type Action = () => void;
type Confirmation = { title: string; hint: string; confirm: string };

export function useUnsavedChanges(dirty: boolean, label: Label, locale: string) {
  const [pending, setPending] = useState<{ action: Action; confirmation?: Confirmation }>();
  const allowed = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !allowed.current &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // A successful save opens the new revision before React renders the clean form.
  // Only bypass the blocker for that synchronous redirect or a confirmed action.
  function proceed(action: Action) {
    allowed.current = true;
    try { action(); }
    finally { allowed.current = false; }
  }

  // Some controls also replace local state. Defer the entire action until confirmed.
  function requestDiscard(action: Action, confirmation?: Confirmation) {
    if (dirty) setPending({ action, confirmation });
    else action();
  }

  const cancel = () => {
    setPending(undefined);
    blocker.reset?.();
  };
  const discard = () => {
    if (pending) {
      setPending(undefined);
      proceed(pending.action);
    } else blocker.proceed?.();
  };
  const warning = (pending || blocker.state === 'blocked') &&
    <Warning label={label} locale={locale} cancel={cancel} discard={discard} confirmation={pending?.confirmation} />;
  return { warning, proceed, requestDiscard };
}

function Warning({ label, locale, cancel, discard, confirmation }: {
  label: Label; locale: string; cancel: Action; discard: Action; confirmation?: Confirmation;
}) {
  // A blocked navigation has no Dialog.Trigger to receive focus on cancellation.
  const [trigger] = useState(() => document.activeElement);
  const leaving = useRef(false);
  return <Dialog.Root open onOpenChange={open => { if (!open) cancel(); }}>
    <Dialog.Content lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} onCloseAutoFocus={event => {
      event.preventDefault();
      if (!leaving.current && trigger instanceof HTMLElement) trigger.focus();
    }}>
      <Dialog.Header>{confirmation?.title ?? label('discovery.leaveTitle')}</Dialog.Header>
      <Dialog.Body>{confirmation?.hint ?? label('discovery.leaveHint')}</Dialog.Body>
      <Dialog.Footer>
        <Dialog.Cancel><Button variant="tertiary" fullWidth>{label('discovery.keepEditing')}</Button></Dialog.Cancel>
        <Button variant={confirmation ? 'default' : 'danger'} fullWidth onClick={() => {
          leaving.current = true;
          discard();
        }}>{confirmation?.confirm ?? label('discovery.discardChanges')}</Button>
      </Dialog.Footer>
    </Dialog.Content>
  </Dialog.Root>;
}
