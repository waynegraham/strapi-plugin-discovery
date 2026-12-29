import { useRef, useState, type ReactNode } from 'react';
import type { ProfileInfo } from '../../server/src/api/profiles';
import type { BoostField, Ranking } from '../../server/src/search-core/ranking';
import type { HelpProps } from './HelpDialog';
import { BoostHelp } from './ProfileHelp';

const fields = ['exactTitle', 'title', 'subject', 'institution', 'description'] as const;
const groups: Record<BoostField, 'subject' | 'institution' | null> = {
  theme: 'subject', material: 'subject', workType: 'subject',
  institution: 'institution', gallery: 'institution', edition: 'institution',
  creator: null, origin: null,
};

export const validBoost = (weight: number) => weight >= 0.1 && weight <= 20;

type Props = HelpProps & {
  info: ProfileInfo;
  ranking: Ranking;
  busy: boolean;
  update: (next: Ranking) => void;
  requestDiscard: (action: () => void) => void;
};

export function ProfileBoosts({ info, ranking, busy, update, label, locale, requestDiscard }: Props) {
  const { boosts, overrides = {} } = ranking;
  const [choice, choose] = useState<BoostField>();
  const controls = useRef<HTMLFieldSetElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const individual = Object.keys(overrides) as BoostField[];
  const available = info.boostFields.filter(key => overrides[key] === undefined);
  const selected = available.find(key => key === choice) ?? available[0];
  const groupLabel = (group: 'subject' | 'institution') => label(`discovery.boostGroup.${group}`);
  const fieldLabel = (key: BoostField) => label(`discovery.boost.${key}`);

  function groupHint(group: 'subject' | 'institution') {
    const inherited = available.filter(key => groups[key] === group);
    return inherited.length ? inherited.map(fieldLabel).join(' · ') : label('discovery.boostUnused');
  }
  function startingWeight(key: BoostField) {
    const group = groups[key];
    return group ? boosts[group] : key === 'creator' ? 7 : 4;
  }
  function inheritance(key: BoostField, added: boolean) {
    if (!info.boostFields.includes(key)) return label('discovery.boostUnavailable');
    const group = groups[key];
    const weight = startingWeight(key);
    if (!group && added) return label('discovery.boostRemoveOff');
    return <>
      {group ? <>{label(added ? 'discovery.boostRestore' : 'discovery.boostInherited')} {groupLabel(group)}</>
        : label('discovery.boostOff')}
      {validBoost(weight) && <> <bdi dir="ltr">×{weight}</bdi></>}
    </>;
  }
  function adjust(key: BoostField, weight: number) {
    update({ ...ranking, overrides: { ...overrides, [key]: weight } });
  }
  function add() {
    if (!selected || !validBoost(startingWeight(selected))) return;
    adjust(selected, startingWeight(selected));
    choose(undefined);
    requestAnimationFrame(() => controls.current?.querySelector<HTMLInputElement>(
      `[data-field="${selected}"] input[type=range]`)?.focus());
  }
  function remove(key: BoostField) {
    const remaining = { ...overrides };
    delete remaining[key];
    const next = { ...ranking };
    if (individual.length === 1) delete next.overrides;
    else next.overrides = remaining;
    update(next);
    choose(key);
    requestAnimationFrame(() => picker.current?.focus());
  }
  function slider(name: string, title: string, hint: ReactNode, weight: number,
    change: (weight: number) => void, field?: BoostField) {
    const id = 'boost-' + name;
    const input = {
      min: 0.1, max: 20, step: 0.1, value: Number.isFinite(weight) ? weight : '',
      disabled: field && !info.boostFields.includes(field),
      'aria-describedby': id + '-hint',
    };
    return <div className="boost" data-field={field} key={name}>
      <label htmlFor={id}>{title}</label>
      <input type="range" {...input} aria-label={title} onChange={event => change(event.target.valueAsNumber)} />
      <input type="number" {...input} id={id} name={name} dir="ltr" aria-invalid={!validBoost(weight)}
        onChange={event => change(event.target.valueAsNumber)} />
      <small id={id + '-hint'}>{hint}</small>
      {field && <button type="button" className="link removeBoost" aria-label={label('discovery.removeBoost') + ' · ' + title}
        onClick={() => remove(field)}>{label('discovery.removeBoost')}</button>}
    </div>;
  }

  return <>
    <div className="bar row">
      <div className="intro"><h3>{label('discovery.fieldBoosts')}</h3><BoostHelp label={label} locale={locale} /></div>
      <button className="link" type="button" disabled={busy} aria-describedby="defaults-hint"
        onClick={() => requestDiscard(() => {
          choose(undefined);
          update(info.hybridAvailable ? info.defaults : { ...info.defaults, fusion: ranking.fusion });
        })}>{label('discovery.useDefaults')}</button>
    </div>
    <fieldset className="settings boostSettings" ref={controls} disabled={busy} aria-label={label('discovery.fieldBoosts')}>
      <p id="defaults-hint">{label(info.revision ? 'discovery.profileBack' : 'discovery.profileReset')} {label('discovery.profileDefaults')}</p>
      {fields.map(key => {
        const grouped = key === 'subject' || key === 'institution';
        return slider(key, grouped ? groupLabel(key) : label(`discovery.boost.${key}`),
          grouped ? groupHint(key) : label(`discovery.boostHint.${key}`), boosts[key],
          weight => update({ ...ranking, boosts: { ...boosts, [key]: weight } }));
      })}
      <h4>{label('discovery.individualBoosts')}</h4>
      {individual.map(key => slider('override-' + key, fieldLabel(key), inheritance(key, true), overrides[key]!,
        weight => adjust(key, weight), key))}
      {info.boostFields.length ? <>
        <div className="inputs boostPicker">
          <select ref={picker} name="boostField" aria-label={label('discovery.boostField')} aria-describedby="boost-source"
            value={selected ?? ''} disabled={!selected} onChange={event => choose(event.target.value as BoostField)}>
            {!selected && <option value="">{label('discovery.boostAll')}</option>}
            {available.map(key => <option key={key} value={key}>{fieldLabel(key)}</option>)}
          </select>
          <button type="button" className="addBoost" disabled={!selected || !validBoost(startingWeight(selected))}
            onClick={add}>{label('discovery.addBoost')}</button>
        </div>
        <small id="boost-source" aria-live="polite">{selected && inheritance(selected, false)}</small>
      </> : <p>{label('discovery.boostNone')}</p>}
    </fieldset>
  </>;
}
