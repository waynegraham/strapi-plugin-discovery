import { useState } from 'react';
import { BulletList, Calendar, Drag, Eye, EyeStriked } from '@strapi/icons';
import type { Field, Path } from '../../server/src/search-core/facets';
import type { Label } from './Overview';

type Props = {
  label: Label; locale: 'en' | 'ar'; fields: Field[]; selected: Field['key']; busy: boolean;
  pathFor: (field: Field) => Path; select: (key: Field['key']) => void;
  edit: (field: Field) => void; move: (from: number, to: number) => void;
};

export function FacetList({ label, locale, fields, selected, busy, pathFor, select, edit, move }: Props) {
  const [drag, setDrag] = useState<{ from: number; over?: number }>();
  return <ol aria-label={label('discovery.sources')}>{fields.map((field, index) => {
    const { issue } = pathFor(field);
    const name = field[locale] || label('discovery.untitledFacet');
    const drop = drag?.over === index && drag.from !== index;
    const unavailable = issue && !field.visible;
    return <li key={field.key} className="facetRow" data-selected={selected === field.key}
      data-drop={drop ? (drag.from < index ? 'after' : 'before') : undefined}
      onDragOver={event => {
        if (!drag || busy) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (drag.over !== index) setDrag({ ...drag, over: index });
      }}
      onDrop={event => {
        if (!drag) return;
        event.preventDefault();
        setDrag(undefined);
        move(drag.from, index);
      }}>
      <button type="button" className="pick" aria-pressed={selected === field.key}
        title={label('discovery.configureFacet') + ' · ' + name} onClick={() => select(field.key)}
        draggable={!busy} onDragStart={event => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('application/x-discovery-facet', 'move');
          setDrag({ from: index });
        }} onDragEnd={() => setDrag(undefined)}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onKeyDown={event => {
          if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
          event.preventDefault();
          const button = event.currentTarget;
          move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
          requestAnimationFrame(() => button.focus());
        }}>
        <Drag className="grip" aria-hidden />
        <span className="tile" aria-hidden>{field.kind === 'range' ? <Calendar /> : <BulletList />}</span>
        <span className="caption"><strong><bdi>{name}</bdi></strong>
          <small>{issue ? label(`discovery.path.${issue}`) : label(`discovery.${field.kind}`)}</small></span>
      </button>
      <button type="button" className="visibility" aria-pressed={field.visible} disabled={busy || unavailable}
        aria-label={label('discovery.visible') + ' · ' + name}
        title={unavailable ? label(`discovery.path.${issue}`) : label(field.visible ? 'discovery.hideFacet' : 'discovery.visible')}
        onClick={() => edit({ ...field, visible: !field.visible })}>
        {field.visible ? <Eye aria-hidden /> : <EyeStriked aria-hidden />}
      </button>
    </li>;
  })}</ol>;
}
