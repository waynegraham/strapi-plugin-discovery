import styled from 'styled-components';

export const Screen = styled.div`
  --ink:#1a3438; --sub:#58696e; --teal:#12635f; --rule:#dce3e4;
  color:var(--ink); font-size:14px; line-height:1.5;
  width:min(100%,1320px); margin:auto; padding:28px clamp(20px,4vw,64px) 64px;
  &, & * {box-sizing:border-box}
  button,input {font:inherit}
  button {cursor:pointer}
  button:disabled {opacity:.55;cursor:default}
  :focus-visible {outline:3px solid #3677ee;outline-offset:3px}
  h1,h2,h3,h4 {font-weight:650;line-height:1.3;margin:0}
  h1 {font-size:26px;letter-spacing:-.025em}
  h2 {font-size:26px}
  h3 {font-size:17px}
  small {font-size:12px;color:var(--sub);font-weight:400}
  header,.row,.connection,.intro,.details,.pager {display:flex;align-items:center;gap:12px;flex-wrap:wrap}
  header,.row {justify-content:space-between}
  header {margin-bottom:22px}
  .connection {color:var(--sub);font-size:13px}
  .connection .connected {color:#1c7353}
  .connection .connected:before,.source:before {content:"";display:inline-block;width:7px;height:7px;
    margin-inline-end:7px;border-radius:100%;background:#4aa779;vertical-align:middle}
  .hero {isolation:isolate;position:relative;color:white;border-radius:13px;padding:26px 32px;
    background:linear-gradient(115deg,#103a40,#155953 78%,#1c6660);overflow:hidden}
  .ornament {position:absolute;inset:0;z-index:-1;color:#cce2bf;opacity:.48;
    mask-image:linear-gradient(90deg,transparent 44%,black)}
  &[dir=rtl] .ornament {transform:scaleX(-1)}
  .source {font-size:12px;color:#e8f7f3;border:1px solid #ffffff45;border-radius:20px;padding:4px 11px;background:#12423f}
  .source:before {background:#99e5b7}
  .search {display:flex;align-items:center;gap:14px;width:min(840px,85%);margin-top:20px;
    background:white;border-radius:9px;padding:6px;padding-inline-start:20px;
    color:var(--sub);box-shadow:0 3px 10px #0a2e3138}
  .search:focus-within {box-shadow:0 0 0 3px #84d8c5}
  .search svg {width:20px;height:20px;fill:currentColor}
  .search input {flex:1;min-width:0;height:42px;border:0;outline:none;color:var(--ink);font-size:16px;background:white}
  .search input::placeholder {color:#76828a}
  .search button,.apply,.pager button {border:0;border-radius:6px;padding:10px 24px;font-weight:600}
  .search button {background:#f6d491;color:#193737;min-width:112px;font-size:15px}
  .search button:hover {background:#ffdfa7}
  .hero p {color:#d8ebe7;font-size:13px;margin-top:12px}
  .layout {display:grid;grid-template-columns:minmax(224px,26%) minmax(0,1fr);align-items:start;gap:26px;margin-top:26px}
  .filters,.list,.empty {background:white;border:1px solid var(--rule);border-radius:10px;overflow:hidden}
  .filters {padding:20px}
  .link {border:0;padding:0;background:none;font-size:13px;font-weight:600;color:var(--teal)}
  .link:hover,a:hover {text-decoration:underline}
  fieldset {border:0;padding:0;margin:15px 0 0;min-width:0}
  legend {font-weight:600;width:100%;margin:0 0 7px;border-top:1px solid var(--rule);padding-top:14px}
  .options {max-height:180px;overflow:auto}
  .options label {display:flex;gap:10px;align-items:center;cursor:pointer;font-size:13px;padding:5px 2px}
  .options label:hover {color:var(--teal)}
  .options input {accent-color:var(--teal);flex-shrink:0;width:16px;height:16px;margin:0}
  .options input:focus-visible {outline-offset:0}
  .options bdi {overflow-wrap:anywhere}
  .options small {margin-inline-start:auto;font-variant-numeric:tabular-nums}
  .years {display:flex;gap:10px}
  .years input {border:1px solid #becbcd;background:white;border-radius:5px;width:50%;min-width:0;color:var(--ink);padding:8px}
  .apply {width:100%;margin-top:16px;background:var(--teal);color:white}
  .apply:hover {background:#0a4d49}
  .toolbar {padding:2px 0 14px;min-height:50px}
  .toolbar h3 span {color:var(--teal);margin-inline-start:4px}
  .toolbar small {margin-inline-start:14px;padding-inline-start:14px;border-inline-start:1px solid #b8c6c7}
  .languages {display:flex;background:#e5eaea;border-radius:7px;padding:3px}
  .languages button {border:0;padding:4px 14px;border-radius:5px;color:#465859;background:none;font-size:13px;font-weight:600}
  .languages [aria-pressed=true] {color:var(--teal);background:white;box-shadow:0 1px 3px #12363228}
  .list:empty {display:none}
  .list li {display:flex;align-items:flex-start;gap:18px;padding:20px 22px}
  .list li+li {border-top:1px solid var(--rule)}
  .list li:hover {background:#f9fcfb}
  .rank {display:grid;place-items:center;color:#506569;background:#eff4f3;border-radius:6px;
    font-variant-numeric:tabular-nums;font-size:13px;font-weight:600;min-width:30px;height:30px}
  .record {flex:1;min-width:0;overflow-wrap:anywhere}
  .details {font-size:12px;color:var(--sub);gap:10px}
  .details > *+* {border-inline-start:1px solid var(--rule);padding-inline-start:10px}
  .code {font:600 12px ui-monospace,Consolas,monospace;letter-spacing:.02em;color:var(--teal)}
  h4 {font-size:18px;line-height:1.5;margin-top:4px}
  h4 a {color:var(--ink);text-decoration:none}
  h4 a span {font-size:15px;color:#427876}
  .record p,.empty p {color:var(--sub);margin-top:4px;line-height:1.65;font-size:14px}
  .record [lang=ar] {font-size:1.12em;line-height:1.7}
  mark {background:#ffebaf;color:inherit;border-radius:2px}
  .score {display:grid;text-align:end;color:var(--teal);font-weight:600;font-variant-numeric:tabular-nums}
  .pager {margin-top:18px}
  .pager button {background:white;color:var(--teal);border:1px solid var(--rule)}
  .empty {padding:40px;text-align:center}
  .empty button {margin-top:12px}
  @media (prefers-color-scheme:dark) {
    header,.toolbar,.pager {background:#f8fafb;padding:12px 14px;border-radius:10px}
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
