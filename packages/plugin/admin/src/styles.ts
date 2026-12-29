import styled, { css } from 'styled-components';

export const connectionIndicator = {
  connected: 'active', unconfigured: 'warning', unavailable: 'error', error: 'error', checking: 'neutral',
} as const;

// The field source dialog renders in a portal outside Screen.
export const lightAccents = css`
  --brand:#222D64; --accent:var(--brand); --tint:#eaf0ff; --tint-hover:#dce5ff;
`;
export const darkAccents = css`
  --accent:#b8ccff; --tint:#24315a; --tint-hover:#334374;
`;

export const Screen = styled.div`
  ${lightAccents}
  --brand-deep:#17214e; --on-brand:#e2e9ff; --highlight:#a7c3ff;
  --ink:#1b2442; --sub:#535e77; --rule:#dce1ee; --surface:#f6f8fd;
  --control-border:#808ca9; --accent-border:#a8b9e6; --focus:#365fc7;
  color:var(--ink); font-size:14px; line-height:1.5;
  width:min(100%,1320px); margin:auto; padding:28px clamp(20px,4vw,64px) 64px;
  &, & * {box-sizing:border-box}
  button,input {font:inherit}
  button {cursor:pointer}
  button:disabled {opacity:.55;cursor:default}
  :focus-visible {outline:3px solid var(--focus);outline-offset:3px}
  h1,h2,h3,h4 {font-weight:650;line-height:1.3;margin:0}
  h1 {font-size:26px;letter-spacing:-.025em}
  h2 {font-size:26px}
  h3 {font-size:17px}
  small {font-size:12px;color:var(--sub);font-weight:400}
  header,.row,.connection,.intro,.details,.pager {display:flex;align-items:center;gap:12px;flex-wrap:wrap}
  header,.row {justify-content:space-between}
  header {margin-bottom:22px}
  .connection {color:var(--sub);font-size:13px}
  .connection .connected {color:var(--accent)}
  [data-indicator]::before {content:"";display:inline-block;width:7px;height:7px;
    margin-inline-end:7px;border-radius:100%;background:var(--sub);vertical-align:middle}
  [data-indicator=active]::before {background:#14804A}
  [data-indicator=warning]::before {background:#B77907}
  [data-indicator=error]::before {background:#C23D4B}
  .health {display:grid;gap:16px;grid-template-columns:minmax(0,1fr);font-variant-numeric:tabular-nums}
  .health .hero {padding:22px 26px}
  .health button {border:0;border-radius:6px;padding:8px 15px;color:white;background:var(--accent);font-weight:600;font-size:13px}
  .health button:hover {filter:brightness(1.12)}
  .health .hero :is(.refresh,.repair) {background:var(--brand-deep);border:1px solid #ffffff88}
  .health .hero .repair {background:#f6d491;color:var(--brand-deep);border-color:#f6d491}
  .health .totals {display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:22px;font-size:13px;color:var(--on-brand)}
  .health .totals div {border-inline-start:2px solid var(--highlight);padding-inline-start:14px}
  .health .totals strong {display:block;font-size:28px;color:white;line-height:1.2;margin-top:3px}
  .health .hero .attention {color:#ffdb94}
  .health .feedback {font-size:14px;color:var(--accent)}
  .health .feedback:empty {display:none}
  .healthGrid {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
  .health article {min-width:0;overflow:auto;padding:18px 22px;background:white;border:1px solid var(--rule);border-radius:10px}
  .health article>small {display:block;margin-top:8px}
  .health article>.row:not(:first-child) {padding:10px 0 2px}
  .health article>.row+.row {margin-top:8px;border-top:1px solid var(--rule)}
  .health .quarantine {background:#fff8ea;border-color:#efca84;color:#764205}
  .healthWarnings ul {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,410px),1fr));
    gap:6px 32px;margin-block-start:10px;padding-inline-start:0;list-style:none}
  .healthWarnings li {display:grid;grid-template-columns:14px 1fr}
  .healthWarnings li::before {margin-block-start:7px}
  .health .warningCount {color:#934f00;font-weight:700}
  .health .code {overflow-wrap:anywhere}
  .health table {width:100%;font-size:13px;margin-top:10px;border-collapse:collapse;white-space:nowrap}
  .health th,.health td {padding:7px 6px;text-align:end}
  .health th:first-child {text-align:start;padding-inline-start:0}
  .health th:last-child,.health td:last-child {padding-inline-end:0}
  .health thead {color:var(--sub);font-size:12px}
  .health tbody tr {border-top:1px solid var(--rule)}
  .health .meter {display:flex;align-items:center;justify-content:flex-end;gap:10px}
  .health progress {accent-color:var(--accent);height:12px;width:clamp(46px,8vw,116px)}
  .health input {padding:7px 10px;background:white;color:var(--ink);border:1px solid var(--control-border);border-radius:6px;width:12em}
  .health form small {max-width:53ch}
  .health form label {font-size:13px;font-weight:600}
  @media(max-width:1100px) {
    .healthGrid {grid-template-columns:minmax(0,1fr)}
    .health .totals {grid-template-columns:repeat(2,1fr)}
  }
  .hero {isolation:isolate;position:relative;color:white;border-radius:13px;padding:26px 32px;
    background:var(--brand);overflow:hidden}
  .hero :focus-visible {outline-color:white}
  .hero .search :focus-visible {outline-color:var(--focus)}
  .ornament {position:absolute;inset:0;z-index:-1;color:var(--highlight);opacity:.32;
    mask-image:linear-gradient(90deg,transparent 44%,black)}
  &[dir=rtl] .ornament {transform:scaleX(-1)}
  .source {font-size:12px;color:var(--on-brand);border:1px solid #ffffff45;border-radius:20px;padding:4px 11px;background:var(--brand-deep)}
  .source::before {box-shadow:0 0 0 1px var(--on-brand)}
  .search {display:flex;align-items:center;gap:14px;width:min(840px,85%);margin-top:20px;
    background:white;border-radius:9px;padding:6px;padding-inline-start:20px;
    color:var(--sub);box-shadow:0 3px 10px #10184038}
  .search:focus-within {box-shadow:0 0 0 3px var(--highlight)}
  .search svg {width:20px;height:20px;fill:currentColor}
  .search input {flex:1;min-width:0;height:42px;border:0;outline:none;color:var(--ink);font-size:16px;background:white}
  .profileSelect {font:inherit;color:var(--ink);background:white;border:0;border-inline-start:1px solid var(--rule);padding:6px 12px}
  .candidateScope {display:flex;gap:4px 12px;flex-wrap:wrap;padding:12px 16px;margin-bottom:14px;
    color:var(--accent);background:var(--tint);border-radius:7px;font-size:13px}
  .candidateScope.fallback {color:#734411;background:#fff0cd}
  @media(max-width:620px) {
    .search:has(.profileSelect) {flex-wrap:wrap;width:100%}
    .search:has(.profileSelect) input {flex-basis:70%}
    .profileSelect {border:0;padding-inline:0;flex:1}
  }
  .search input::placeholder {color:var(--sub)}
  .search button,.apply,.pager button {border:0;border-radius:6px;padding:10px 24px;font-weight:600}
  .search button {background:#f6d491;color:var(--brand-deep);min-width:112px;font-size:15px}
  .search button:hover {background:#ffdfa7}
  .hero p {color:var(--on-brand);font-size:13px;margin-top:12px}
  .layout {display:grid;grid-template-columns:minmax(224px,26%) minmax(0,1fr);align-items:start;gap:26px;margin-top:26px}
  .filters,.list,.empty {background:white;border:1px solid var(--rule);border-radius:10px;overflow:hidden}
  .filters {padding:20px}
  .link {border:0;padding:0;background:none;font-size:13px;font-weight:600;color:var(--accent)}
  .link:hover,a:hover {text-decoration:underline}
  fieldset {border:0;padding:0;margin:15px 0 0;min-width:0}
  legend {font-weight:600;width:100%;margin:0 0 7px;border-top:1px solid var(--rule);padding-top:14px}
  .options {max-height:180px;overflow:auto}
  .options label {display:flex;gap:10px;align-items:center;cursor:pointer;font-size:13px;padding:5px 2px}
  .options label:hover {color:var(--accent)}
  .options input {accent-color:var(--accent);flex-shrink:0;width:16px;height:16px;margin:0}
  .options input:focus-visible {outline-offset:0}
  .options bdi {overflow-wrap:anywhere}
  .filterId {display:block;color:var(--sub);font:12px/1.5 ui-monospace,Consolas,monospace}
  .options small {margin-inline-start:auto;font-variant-numeric:tabular-nums}
  .years {display:flex;gap:10px}
  .years input {border:1px solid var(--control-border);background:white;border-radius:5px;width:50%;min-width:0;color:var(--ink);padding:8px}
  .apply {width:100%;margin-top:16px;background:var(--accent);color:white}
  .apply:hover {background:var(--brand-deep)}
  .toolbar {padding:2px 0 14px;min-height:50px}
  .toolbar h3 span {color:var(--accent);margin-inline-start:4px}
  .toolbar small {margin-inline-start:14px;padding-inline-start:14px;border-inline-start:1px solid var(--rule)}
  .pendingSearch {margin-bottom:14px;padding:12px 16px;border-radius:7px;background:#fff0cd;color:#734411;font-size:13px}
  .pendingSearch [role=status] {flex:1 1 32ch}
  .languages {display:flex;background:#e4e8f3;border-radius:7px;padding:3px}
  .languages button {border:0;padding:4px 14px;border-radius:5px;color:var(--sub);background:none;font-size:13px;font-weight:600}
  .languages [aria-pressed=true] {color:var(--accent);background:white;box-shadow:0 1px 3px #10184028}
  .list:empty {display:none}
  .list li {display:flex;align-items:flex-start;gap:18px;padding:20px 22px}
  .list li+li {border-top:1px solid var(--rule)}
  .list li:hover {background:var(--surface)}
  .rank {display:grid;place-items:center;color:var(--sub);background:var(--tint);border-radius:6px;
    font-variant-numeric:tabular-nums;font-size:13px;font-weight:600;min-width:30px;height:30px}
  .record {flex:1;min-width:0;overflow-wrap:anywhere}
  .details {font-size:12px;color:var(--sub);gap:10px}
  .details > *+* {border-inline-start:1px solid var(--rule);padding-inline-start:10px}
  .code {font:600 12px ui-monospace,Consolas,monospace;letter-spacing:.02em;color:var(--accent)}
  h4 {font-size:18px;line-height:1.5;margin-top:4px}
  h4 a {color:var(--ink);text-decoration:none}
  h4 a span {font-size:15px;color:var(--accent)}
  .record p,.empty p {color:var(--sub);margin-top:4px;line-height:1.65;font-size:14px}
  .record [lang=ar] {font-size:1.12em;line-height:1.7}
  mark {background:#ffebaf;color:inherit;border-radius:2px}
  .score {display:grid;text-align:end;color:var(--accent);font-weight:600;font-variant-numeric:tabular-nums}
  .pager {margin-top:18px}
  .pager button {background:white;color:var(--accent);border:1px solid var(--rule)}
  .empty {padding:40px;text-align:center}
  .empty button {margin-top:12px}
  .sections {display:flex;flex-wrap:wrap;gap:3px;background:#e4e8f3;padding:4px;border-radius:9px;max-width:100%}
  .sections a,.healthLink {display:flex;align-items:center;gap:7px;padding:6px 10px;min-height:34px;
    position:relative;color:var(--accent);text-decoration:none;font-weight:600;font-size:13px;border-radius:6px}
  .sections a:not([aria-current]) {color:var(--sub)}
  .sections .divider {margin-inline-start:13px}
  .sections .divider:before {content:"";position:absolute;inset-inline-start:-9px;height:18px;width:1px;background:#b6bfd6}
  .sections a:hover,.healthLink:hover {color:var(--brand);background:white;text-decoration:none}
  .sections a[aria-current],.connection .healthLink[aria-current] {background:var(--brand);color:white}
  .sections a:focus-visible,.healthLink:focus-visible {outline-offset:1px}
  .healthLink {min-height:30px;padding:4px 8px}
  .connection .link {margin-inline-end:6px}
  .inspector .search {width:100%;margin-top:16px}
  .inspector .languages {background:var(--brand-deep)}
  .inspector .languages button[aria-pressed=false] {color:white}
  .lab .labForm {display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin-top:18px}
  .lab .search {margin:0;flex:1 1 330px}
  .lab .search select {flex:1;min-width:0;background:white;border:0;color:var(--ink);height:42px}
  .lab .variant,.lab .uuid,.lab .grade {border-radius:7px;background:white;font:inherit;color:var(--ink);
    padding:10px;border:1px solid var(--rule);max-width:100%}
  .lab .variant,.lab .uuid {height:54px}
  .lab .template {color:white;text-decoration:underline;font-size:13px;background:none;border:0}
  .lab .ornament {opacity:.18}
  .lab .hero p {overflow-wrap:anywhere;color:white}
  .lab .hideRanks {display:flex;align-items:center;gap:7px;margin-top:8px;cursor:pointer;color:white}
  .lab .hideRanks input {width:16px;height:16px;accent-color:var(--highlight)}
  .lab .baseline summary {cursor:pointer;color:var(--accent);font-weight:600;margin-top:8px}
  .lab .measures>strong {grid-column:1/-1;overflow-wrap:anywhere}
  .lab .uuid {flex:1 1 300px}
  .lab .feedback:not(:empty) {color:var(--accent);padding-top:14px}
  .lab .actions {padding:18px 0 12px}
  .lab .gradingHint {margin-bottom:16px;font-size:13px}
  .lab .baseline .warning {margin-top:12px;font-size:13px}
  .lab .actions .reset {padding:8px 15px;background:var(--accent)}
  .lab .lanes {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;align-items:start}
  .lab .lanes .list {border:0;border-radius:0 0 12px 12px}
  .lab .lanes .draft .bar {background:var(--tint);border-radius:12px 12px 0 0}
  .lab .list li {gap:12px;padding:16px}
  .lab .record h4 {font-size:16px}
  .lab .grade {margin-top:8px;font-size:12px;padding:6px;min-width:130px}
  .lab .pool .grade {margin:0}
  .lab .move {color:var(--accent);font-weight:bold;font-size:13px}
  .lab .move.down {color:#a65128}
  .lab .contributions {display:grid;gap:5px;margin-top:10px;color:var(--ink);font-size:12px;font-variant-numeric:tabular-nums}
  .lab .contributions div {display:flex;flex-wrap:wrap;gap:3px 12px;justify-content:space-between;border-top:1px solid var(--rule);padding-top:5px}
  .lab .contributions div>bdi {color:var(--accent);font-weight:600}
  .lab .evidence {display:flex;flex-wrap:wrap;gap:5px;margin-top:8px}
  .lab .evidence span {color:var(--accent);background:var(--tint);font-size:12px;border-radius:5px;padding:3px 7px}
  .lab .baseline {margin-bottom:20px;padding:16px 20px}
  .lab .measures {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin:14px 0;gap:12px}
  .lab .measures>div {display:flex;flex-direction:column;gap:3px;background:var(--surface);border-radius:8px;padding:12px 14px}
  .lab .measures strong {font-size:14px;font-weight:600}
  .lab .measures dl {display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:auto;padding-top:8px}
  .lab .measures dt {font-size:12px;color:var(--sub)}
  .lab .measures dd {color:var(--accent);font-size:18px;font-weight:600;font-variant-numeric:tabular-nums}
  @media(max-width:980px) {
    .lab .lanes {grid-template-columns:1fr}
    .lab .measures {grid-template-columns:repeat(2,minmax(0,1fr))}
  }
  @media(max-width:530px) {
    .lab .labForm .search {width:100%;gap:6px}
    .lab .search button {padding:10px;min-width:auto}
    .lab .measures {grid-template-columns:1fr}
    .lab .list li {flex-wrap:wrap}
    .lab .score {display:flex;align-items:center;width:100%;gap:6px}
    .lab .grade {margin:0;margin-inline-start:auto}
  }
  .profiles,.profiles .panel {container-type:inline-size}
  .profileGrid {display:grid;grid-template-columns:minmax(390px,1fr) minmax(0,1.2fr);
    gap:22px;margin-top:22px;align-items:start}
  .profiles .bar .intro,.fields .bar .intro {gap:8px}
  .profiles .bar .link {min-height:32px}
  .profiles .boostSettings {padding-block-start:14px}
  .profiles .boostSettings p:first-child {margin:0 0 14px}
  .profiles .boost {display:grid;grid-template-columns:minmax(0,1.15fr) minmax(90px,1fr) 70px;
    grid-template-areas:'name slider number' 'hint slider number';gap:1px 12px;align-items:center}
  .profiles .boost[data-field] {grid-template-areas:'name slider number' 'hint hint remove'}
  .boost + .boost,.boost + .boostPicker {margin-block-start:13px}
  .boost label {grid-area:name}
  .boost small {grid-area:hint;line-height:1.4}
  .boost input {min-width:0;width:100%}
  .boost input[type=range] {grid-area:slider;accent-color:var(--accent);cursor:pointer;min-height:32px;margin:0}
  .boost input[type=number] {background:white;color:var(--ink);text-align:center;cursor:text;
    grid-area:number;padding:6px;border:1px solid var(--control-border);border-radius:6px;font-variant-numeric:tabular-nums}
  .boost input[aria-invalid=true] {outline:2px solid #a0392d}
  .profiles .removeBoost {grid-area:remove;color:#a0392d;min-height:28px}
  .profiles .boostPicker {grid-template-columns:minmax(0,1fr) auto;gap:10px}
  .profiles .boostPicker select {margin:0}
  .profiles .addBoost {padding:8px 14px;color:var(--accent);background:var(--tint);border:1px solid var(--control-border);
    border-radius:6px;font-size:13px;font-weight:600}
  .profiles .addBoost:hover:enabled {background:var(--tint-hover)}
  .profiles .boostPicker + small {display:block;margin-block-start:6px}
  .profiles .rankingSettings {border-block-start:1px solid var(--rule)}
  .profiles .controls {grid-template-columns:1.45fr 1fr}
  .profiles .fusion {grid-template-columns:1.4fr 1fr 1fr;gap:10px;margin-top:16px}
  .profiles .inputs label {min-width:0}
  .profiles .settings h4 {font-size:15px;margin:15px 0 8px;padding-top:14px;border-top:1px solid var(--rule)}
  .profiles .modes {flex-wrap:wrap}
  .profiles .modes button {flex:1;padding:6px}
  .profiles p {color:var(--sub);font-size:13px;line-height:1.6;margin-top:10px}
  .profiles .hero p {color:var(--on-brand)}
  .profiles .search {width:100%;margin:0;border:1px solid var(--control-border);gap:8px;padding-inline-start:14px;box-shadow:none}
  .profiles .search button {background:var(--accent);color:white;min-width:0;padding-inline:16px}
  .profiles .search input {height:36px;font-size:14px}
  .profiles .search input::placeholder {color:var(--sub)}
  .profiles .search:focus-within {outline:3px solid var(--focus);outline-offset:3px}
  .profiles .search input:focus-visible {outline:none}
  .profiles .summary {padding:16px 0 10px}
  .profiles .list li {gap:12px;padding:13px}
  .profiles .record h4 {font-size:16px;margin-top:2px}
  .profiles .signals {display:flex;gap:5px;flex-wrap:wrap;margin-top:6px}
  .signals span {display:flex;align-items:center;gap:6px;padding:3px 7px;border-radius:5px;
    background:var(--tint);color:var(--accent);font-size:12px;font-weight:600}
  .signals bdi {font-size:11px;font-variant-numeric:tabular-nums}
  @container (max-width:820px) {
    .profileGrid {grid-template-columns:minmax(0,1fr)}
  }
  @container (max-width:420px) {
    .profiles .boost,.profiles .boost[data-field] {grid-template-columns:minmax(0,1fr) 70px;
      grid-template-areas:'name name' 'hint hint' 'slider number';row-gap:4px}
    .profiles .boost[data-field] {grid-template-areas:'name remove' 'hint hint' 'slider number'}
    .profiles .inputs {grid-template-columns:minmax(0,1fr)}
    .profiles .list li {gap:8px;padding:10px;flex-wrap:wrap}
    .profiles .signals span {flex-wrap:wrap}
  }
  ${({ theme }) => theme.colorScheme === 'dark' && css`
    .profiles {color-scheme:dark;--ink:${theme.colors.neutral800};--sub:${theme.colors.neutral500};
      --rule:${theme.colors.neutral200};--focus:var(--highlight);color:var(--ink);
      ${darkAccents}
    }
    .profiles .panel,.profiles .list,.profiles .inputs select,.profiles .inputs input:not([type=checkbox]),
    .profiles .search,.profiles .search input,.profiles .boost input[type=number] {background:${theme.colors.neutral0}}
    .profiles .sample,.profiles .modes,.profiles .rank,.profiles .list li:hover {
      color:var(--ink);background:${theme.colors.neutral100};border-color:var(--rule)}
    .profiles .modes button {color:var(--ink)}
    .profiles .modes button[aria-pressed=true],.profiles .notice.draftHandoff {background:var(--tint);color:var(--accent)}
    .profiles .search button,.profiles .persist {color:var(--brand-deep)}
    .profiles .removeBoost {color:#ffab9e}
    .profiles .boost input[aria-invalid=true] {outline-color:#ffab9e}
  `}
  .vocabulary .pair {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}
  .vocabulary .settings {gap:11px}
  .vocabulary .settings:has(+ .ruleSave) {padding-bottom:0}
  .vocabulary .ruleSave {display:grid;gap:8px;padding:0 20px 20px;text-align:center}
  .vocabulary .switch {border-bottom:0;border-top:1px solid var(--rule);padding-bottom:0}
  .vocabulary .intro.link {gap:5px}
  :is(.editor,.health) .helpTrigger {display:flex;align-items:center;gap:5px;padding:4px 8px;border:0;border-radius:6px;
    background:var(--tint);color:var(--accent);font-size:13px;font-weight:600}
  :is(.editor,.health) .helpTrigger:hover {background:var(--tint-hover)}
  .vocabulary .remove {color:#a0392d}
  .vocabulary .example p {font-size:13px;color:var(--sub);line-height:1.6}
  .vocabulary .sources ol {max-height:300px;overflow:auto}
  .vocabulary .inputs .apply,.vocabulary .ruleSave .apply {margin:0}
  .vocabulary .exampleGroup > strong {display:block;font-size:16px}
  .vocabulary .exampleGroup > strong bdi {display:inline-block;background:#fff1ce;
    color:#704917;padding:4px 10px;border-radius:6px;margin-top:6px}
  .vocabulary .addition {border:1px solid var(--accent-border);background:var(--tint);border-radius:8px;
    padding:10px 14px;margin-top:10px;color:var(--accent)}
  .vocabulary .addition .row {font-weight:600;font-size:16px}
  .vocabulary .explain {margin-top:18px}
  .analysisLayout {display:grid;grid-template-columns:minmax(0,1.6fr) minmax(340px,1fr);align-items:start;gap:22px;margin-top:22px}
  .analysisExamples {min-width:0}
  .analysisLayout .empty {border:none}
  .lane {padding:15px 20px;border-bottom:1px solid var(--rule)}
  .lane ol,.wordLists {display:flex;gap:10px;margin-top:10px}
  .lane ol {list-style:none;flex-wrap:wrap}
  .lane li {display:grid;gap:3px;text-align:center;min-width:0;overflow-wrap:anywhere}
  .token {padding:4px 14px;background:var(--tint);border:1px solid var(--accent-border);border-radius:7px;
    color:var(--accent);font-size:17px;font-weight:600;white-space:pre-wrap}
  .lane[data-kind=exact] .token {background:#fff5dc;border-color:#f3dfb2;color:#664b19}
  .footnote,.analysisLayout p {color:var(--sub);font-size:13px;line-height:1.55}
  .footnote {padding:15px 20px}
  .inspector .settings {padding-block:0}
  .inspector .termProtection {margin-top:20px;padding:18px 20px}
  .termProtection p {margin-top:6px}
  .wordLists label {min-width:0;flex:1}
  .wordLists textarea {display:block;background:white;color:var(--ink);border:1px solid var(--control-border);
    width:100%;line-height:1.5;font-family:inherit;font-size:15px;
    resize:vertical;border-radius:6px;padding:8px;margin-top:5px}
  .wordLists textarea:disabled {background:var(--surface)}
  .impact {padding:14px 20px;background:var(--surface);border-top:1px solid var(--rule);border-radius:0 0 12px 12px}
  @media(max-width:920px) {
    .analysisLayout {grid-template-columns:1fr}
  }
  .sections svg,.healthLink svg,.editor button svg,.health .helpTrigger svg {width:16px;height:16px;fill:currentColor;flex-shrink:0}
  .editor .hero {padding:23px 26px}
  .editor .hero p {margin-top:8px}
  .reset,.persist {border:1px solid #ffffff87;border-radius:7px;background:var(--brand-deep);color:white;
    padding:9px 17px;font-weight:600}
  .persist {background:#ffdc99;color:var(--ink);border-color:#ffdc99}
  .editor .notice {padding:12px 16px;margin-top:16px;background:var(--tint);border-radius:8px;overflow-wrap:anywhere}
  .notice a {color:var(--accent)}
  .editor .warning {color:#844600;background:#fff3da;padding:10px 14px;border-radius:6px}
  .warning .link {margin-inline-start:14px}
  .panels {display:grid;grid-template-columns:minmax(210px,.9fr) minmax(315px,1.28fr) minmax(270px,1fr);
    gap:20px;margin-top:22px;align-items:start}
  .panel {background:white;border-radius:12px;border:1px solid var(--rule);min-width:0;
    box-shadow:0 2px 5px #10184004}
  .bar {border-bottom:1px solid var(--rule);padding:14px 19px;min-height:62px;gap:8px}
  .pill,.tile {display:grid;place-items:center;color:var(--accent);background:var(--tint);border-radius:8px}
  .pill[data-indicator] {display:inline-flex;align-items:center}
  .pill {min-width:25px;padding:2px 7px;font-size:13px;font-weight:650}
  .sources ol {padding:8px;list-style:none}
  .pick {display:flex;width:100%;align-items:center;gap:12px;text-align:start;padding:12px;
    background:white;color:inherit;border:1px solid transparent;border-radius:8px}
  .pick:hover {background:var(--surface)}
  .pick[aria-pressed=true] {background:var(--tint);border-color:var(--accent-border);color:var(--accent)}
  .tile {width:34px;height:34px;flex-shrink:0;background:var(--tint);color:var(--sub)}
  .pick[aria-pressed=true] .tile {background:var(--accent);color:white}
  .caption {display:grid;overflow-wrap:anywhere}
  .editor strong {font-weight:600}
  .fields .bar {padding-inline:15px}
  .facetHint {padding:12px 16px 4px;font-size:13px;color:var(--sub)}
  .facetRow {display:flex;align-items:center;gap:6px;padding-inline-end:6px;
    border:1px solid transparent;border-radius:8px}
  .facetRow:hover {background:var(--surface)}
  .facetRow[data-selected=true] {background:var(--tint);border-color:var(--accent-border);color:var(--accent)}
  .facetRow[data-drop=before] {box-shadow:0 -3px var(--accent)}
  .facetRow[data-drop=after] {box-shadow:0 3px var(--accent)}
  .facetRow .pick {min-width:0;flex:1;padding:10px 4px;gap:8px;background:transparent;border:0}
  .facetRow .grip {color:var(--sub);cursor:grab}
  .facetRow .visibility {display:grid;place-items:center;border:0;border-radius:6px;flex-shrink:0;
    color:var(--sub);background:transparent;width:34px;height:34px}
  .facetRow .visibility[aria-pressed=true] {color:var(--accent)}
  .facetRow .visibility:hover:enabled {background:var(--tint-hover)}
  .fields .switch span {flex:1;min-width:0;overflow-wrap:anywhere}
  .fields .inputs label + small {display:block;margin-top:7px}
  .sort {display:flex;gap:9px;align-items:center;font-size:12px;color:var(--sub)}
  .sort button {border-radius:5px;border:1px solid var(--rule);background:white;color:var(--accent);
    width:30px;height:30px;display:grid;place-items:center}
  .sort button:hover:not(:disabled) {background:var(--tint)}
  .settings {padding:20px;margin:0}
  .editor label {font-size:13px;font-weight:600;display:block}
  .editor .switch {display:flex;padding:16px 0;border-bottom:1px solid var(--rule);cursor:pointer;font-size:14px}
  .switch input {appearance:none;cursor:pointer;margin:0;display:flex;align-items:center;
    width:38px;height:22px;background:#8a95af;border:none;border-radius:18px;padding:3px}
  .switch input:checked {background:var(--accent);justify-content:flex-end}
  .switch input:before {content:"";display:block;width:16px;height:16px;border-radius:50%;background:white}
  .inspector .switch {align-items:center;justify-content:space-between;gap:12px;padding-block:10px;cursor:default}
  .inspector .switch:last-child {border-bottom:0}
  .inspector .switch input {flex-shrink:0}
  .inspector .switch label {font-size:14px}
  .inspector .settings:enabled label {cursor:pointer}
  .inspector .switch a {display:inline-flex;align-items:center;gap:5px;color:var(--accent);text-decoration:underline;
    text-underline-offset:3px;min-height:24px}
  .inspector .switch svg {width:12px;height:12px;fill:currentColor}
  .binding {display:grid;gap:8px;background:var(--surface);padding:13px;border-radius:7px;font-size:12px;color:var(--sub)}
  .binding div {display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 12px;justify-content:space-between}
  .binding bdi {overflow-wrap:anywhere}
  .settings .warning {margin-top:10px;font-size:13px}
  .inputs {display:grid;gap:15px}
  .inputs input:not([type=checkbox]),.inputs select,.extent bdi {line-height:1.5;color:var(--ink);
    font-family:inherit;font-size:14px;font-weight:400;display:block;width:100%;background:white;
    border:1px solid var(--control-border);padding:8px 10px;margin-top:6px;border-radius:6px;min-height:39px}
  .inputs input:disabled,.inputs select:disabled,.switch input:disabled {opacity:.65;cursor:default}
  .inputs .years label {width:50%;min-width:0}
  .manageSources {display:flex;gap:8px;align-items:center;justify-content:center;margin:12px 12px 0;
    width:calc(100% - 24px);border:1px solid var(--rule);border-radius:7px;color:var(--accent);font-weight:600;padding:9px}
  .manageSources:hover {background:var(--surface)}
  .manageSources svg {height:16px;width:16px;flex:none;fill:currentColor}
  .manageSources + .addFacet {margin-top:6px}
  .addFacet {display:flex;align-items:center;justify-content:center;gap:8px;margin:12px 12px 0;
    width:calc(100% - 24px);border:1px solid var(--control-border);border-radius:7px;background:var(--surface);
    color:var(--accent);font-weight:600;padding:9px}
  .addFacet:hover {background:var(--tint)}
  .addFacet span {font-size:20px;line-height:1}
  .unavailableSource {padding:10px 14px;font-size:13px}
  .paired {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:end;gap:12px}
  .paired label,.bindingBuilder label,.inputs select {min-width:0;max-width:100%}
  .bindingBuilder {padding-block:12px;border-bottom:1px solid var(--rule);gap:12px}
  .relationTarget {font-size:12px;color:var(--sub);display:flex;gap:6px;flex-wrap:wrap;justify-content:space-between}
  .relationTarget bdi {color:var(--accent);overflow-wrap:anywhere}
  .customFoot {display:grid;gap:12px;margin-block-start:16px;overflow-wrap:anywhere}
  .customFoot .link {justify-self:start;color:#9b3830}
  .findValue {width:100%;margin:8px 0 4px;padding:8px 10px;background:white;color:var(--ink);
    border:1px solid var(--control-border);border-radius:6px;font-size:13px}
  @media(max-width:440px) { .paired {grid-template-columns:1fr} }
  .sample {border-color:var(--rule);background:var(--surface)}
  .sample .languages button {padding-inline:9px}
  .example {padding:16px 20px 20px;overflow-wrap:anywhere}
  .exampleGroup {padding-top:15px}
  .exampleGroup+.exampleGroup {border-top:1px solid var(--rule);margin-top:14px}
  .choices {max-height:155px;overflow:auto;margin-top:6px}
  .choices > div {display:flex;gap:9px;align-items:baseline;padding-block:4px;font-size:13px}
  .choices > div:before {content:"";width:13px;height:13px;flex-shrink:0;border:1px solid var(--control-border);
    border-radius:3px;background:white;align-self:center}
  .choices small {margin-inline-start:auto;font-variant-numeric:tabular-nums;color:var(--sub);padding-inline:4px}
  .extent {display:flex;gap:10px}
  .extent bdi {color:var(--sub);width:50%;min-width:0}
  @media(max-width:1040px) {
    .panels {grid-template-columns:minmax(215px,1fr) minmax(300px,1.6fr)}
    .sample {grid-column:1/-1}
  }
  @media(max-width:700px) {
    .panels {grid-template-columns:1fr}
    .sections {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%}
    .sections a {padding:6px;gap:5px;overflow-wrap:anywhere}
    .sections .divider {margin:0}
    .sections .divider:before {display:none}
    .sources ol {max-height:240px;overflow:auto}
  }
  @media (prefers-color-scheme:dark) {
    header,.toolbar,.pager {background:var(--surface);padding:12px 14px;border-radius:10px}
    .toolbar {margin-bottom:10px}
  }
  @media(max-width:900px) {
    .layout {grid-template-columns:1fr;gap:16px}
    .filters {display:grid;grid-template-columns:1fr 1fr;gap:8px 18px}
    .filters .row {grid-column:1/-1}
    .apply {align-self:end}
    .search {width:100%}
  }
  @media(max-width:580px) {
    .hero,.filters,.list li {padding:16px}
    .list li,.search {gap:8px}
    .search {padding-inline-start:10px}
    .search button {padding:10px;min-width:0}
    .search svg {display:none}
    .filters {display:block}
    .connection {gap:6px}
  }
`;
