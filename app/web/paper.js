// 명세, 작업, 결정 이유 문서를 읽기 좋게 그린다. 정해진 양식은 상자와 카드로, 양식과 다르게 쓴 것은 빠뜨리지 않고 보통 글로 보인다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { DiffLines, GRADES, html, Icon, lineDiff, link, Mark, Text, useDoc } from './core.js';

const clean = (text) => text.replace(/\r/g, '').replace(/^---\n[\s\S]*?\n---\n/, '');
/** 작업 문서의 맨 위에 적힌 것 */
const front = (text, key) => new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(/^---\n([\s\S]*?)\n---\n/.exec(text.replace(/\r/g, ''))?.[1] ?? '')?.[1].trim() ?? '';
const listOf = (text) => text.split(',').map((one) => one.trim()).filter(Boolean);

/**
 * 문서를 첫 문단과 묶음으로 나눈다. 묶음은 { top: 큰 제목, name, rows }이고, 줄은 셋 중 하나다.
 * item: 글머리표나 번호가 붙은 줄(id는 R1, C1, 1 같은 이름), head: 묶음 안의 작은 제목, raw: 나머지. 적힌 그대로 둔다.
 */
export function parse(source) {
  const parts = [];
  let lead = '';
  let top = '';
  let code;
  let fresh = true; // 앞줄이 비었으면 이어지는 글이 아니다.
  const part = (name) => { parts.push({ top, name, rows: [] }); return parts.at(-1); };
  const now = () => parts.at(-1) ?? part('');
  const raw = (line, join) => { const { rows } = now(); if (join && rows.at(-1)?.kind === 'raw') rows.at(-1).text += `\n${line}`; else rows.push({ kind: 'raw', text: line }); };
  const lines = clean(source).split('\n');
  for (const [at, line] of lines.entries()) {
    if (code) { raw(line, true); code = !line.startsWith('```'); fresh = !code; continue; }
    if (line.startsWith('```')) { raw(line); code = true; continue; }
    const head = /^(#+) (.*)/.exec(line);
    const item = /^(\s*)(?:[-*]|(\d+)[.)]) (?:([RPC]\d+) )?(.*)/.exec(line);
    const last = parts.at(-1)?.rows.at(-1);
    if (head?.[1] === '#') { /* 이름은 따로 크게 보인다. */ } else if (head?.[1] === '##') { top = head[2]; part(top); } else if (head?.[1] === '###') part(head[2]);
    else if (head) now().rows.push({ kind: 'head', text: head[2] });
    else if (item) now().rows.push({ kind: 'item', deep: item[1].length > 1, id: item[3] ?? item[2] ?? '', text: item[4] });
    else if (!line.trim() || line === '---') { fresh = true; continue; }
    else if (line.startsWith('|')) raw(line, !fresh);
    else if (last?.kind === 'item' && !fresh) last.text += ` ${line.trim()}`;
    // 짧은 한 줄 바로 아래에 목록이 오면 그 목록의 제목이다.
    else if (fresh && line.length < 40 && !/[.다]$/.test(line.trim()) && /^\s*(?:[-*]|\d+[.)]) /.test(lines[at + 1] ?? '')) now().rows.push({ kind: 'head', text: line.trim() });
    else if (parts.length === 0 && (!lead || !fresh)) lead += `${lead && ' '}${line.trim()}`;
    else raw(line, !fresh);
    fresh = false;
  }
  return { lead, parts: parts.filter(({ rows }) => rows.length > 0) };
}
const items = ({ rows }) => rows.filter(({ kind }) => kind === 'item');

const TOKEN = /(\*\*[^*]+\*\*|`[^`]+`|F\d{2,}(?:-\d+)?(?:의)? ?R\d+(?:(?:, ?|~)R?\d+)*|F\d{2,}(?:-\d+)?|\b[RPC]\d+(?:~[RPC]?\d+)?)/;
const NUMBER = /((?<![\w「.])[-+]?\d+(?:[.,]\d+)*(?:~\d+(?:\.\d+)?)?(?:초|배|%|마리|개|번|종|프레임|칸|점|분|단계)?(?![\d\w]))/;
/** 글 속의 숫자는 눈에 띄게, 다른 문서의 번호는 기능 이름으로 */
export function Rich({ text, refs }) {
  return text.split(TOKEN).map((part) => {
    if (part.startsWith('**')) return html`<b>${part.slice(2, -2)}</b>`;
    if (part.startsWith('`')) return html`<code>${part.slice(1, -1)}</code>`;
    const [, id, , rule = ''] = /^(F\d{2,})(-\d+)?(?:의)? ?(R.*)?$/.exec(part) ?? [];
    const known = id && !/^F\d+-/.test(part) && refs?.names?.[id];
    if (known) return html`${known.category === undefined ? html`<span class="ref" title=${part}>${known.name}</span>` : html`<a class="ref" title=${part} href=${link(refs.game, 'features', id)}>${known.name}</a>`}${rule && html`의 <span class="ref-no">${rule}</span>`}`;
    if (id || /^[RPC]\d/.test(part)) return html`<span class="ref-no">${part}</span>`;
    return part.split(NUMBER).map((one, at) => (at % 2 ? html`<b class="figure">${one}</b>` : one));
  });
}

/** 첫 문장과 덧붙인 설명. 괄호나 따옴표 안에서는 나누지 않는다. */
export function firstOf(text) {
  for (const { index } of text.matchAll(/[가-힣)」'"`]\.\s+/g)) {
    const first = text.slice(0, index + 2);
    const even = (mark) => first.split(mark).length % 2 === 1;
    if (even('`') && even('"') && even('**') && first.split('(').length === first.split(')').length && first.split('「').length === first.split('」').length) return [first.trim(), text.slice(index + 2).trim()];
  }
  return [text, ''];
}

/** 줄 하나. 첫 문장은 또렷하게, 설명은 그 아랫줄에 */
function Row({ row, refs, tail, plain }) {
  const why = /^원인: /.test(row.text);
  const [first, rest] = plain ? [row.text, ''] : firstOf(row.text.replace(/^원인: /, ''));
  return html`<li class=${`${row.id ? '' : 'dot'} ${row.deep ? 'deep' : ''}`}>${row.id && html`<i>${row.id}</i>`}<p>${why && html`<em class="tag me">원인</em>`}<strong><${Rich} text=${first} refs=${refs} /></strong>${rest && html`<span><${Rich} text=${rest} refs=${refs} /></span>`}</p>${tail}</li>`;
}
/** 이어지는 줄은 한 목록으로 묶고, 사이에 낀 제목과 글은 그 자리에 둔다. */
function Rows({ rows, refs, plain }) {
  const groups = [];
  for (const row of rows) if (row.kind === 'item' && Array.isArray(groups.at(-1))) groups.at(-1).push(row); else groups.push(row.kind === 'item' ? [row] : row);
  return groups.map((one) => (Array.isArray(one) ? html`<ul>${one.map((row) => html`<${Row} row=${row} refs=${refs} plain=${plain} />`)}</ul>` : one.kind === 'head' ? html`<h4>${one.text}</h4>` : html`<div class="loose"><${Text} source=${one.text} /></div>`));
}

export const Box = ({ title, count, icon, kind = '', at, children }) => html`<section class=${`box ${kind}`} data-at=${at}><h3>${icon && html`<${Icon} of=${icon} />`}${title}${count > 0 && html`<small>${count}</small>`}</h3>${children}</section>`;
/** 글 하나를 상자 하나에. 작업 팝업의 할 일과 구현 계획이 쓴다. */
export const TextBox = ({ title, source, refs }) => { const { lead, parts } = parse(source); return html`<${Box} title=${title} count=${parts.length === 1 && !lead ? items(parts[0]).length : 0}>${lead && html`<p class="loose"><${Rich} text=${lead} refs=${refs} /></p>`}${parts.map((part) => html`${part.name && html`<h4>${part.name}</h4>`}<${Rows} rows=${part.rows} refs=${refs} />`)}</${Box}>`; };
export const ListBox = ({ title, lines, refs }) => html`<${Box} title=${title} count=${lines.length}><ul>${lines.map((text) => html`<${Row} row=${{ text }} refs=${refs} />`)}</ul></${Box}>`;

// ---- 명세 ----

const isBan = (name) => /^하지 않/.test(name);
const isTry = (name) => name === '플레이 확인';
const isCode = (name) => name === '코드 위치';
const iconOf = ({ top }) => (isBan(top) ? 'ban' : isTry(top) ? 'play' : undefined);
export const Rules = ({ parts, refs }) => html`${parts.filter(({ top }) => !isCode(top)).map((part) => html`<${Box} key=${part.name} at=${part.name} title=${part.name || '내용'} count=${items(part).length} icon=${iconOf(part)} kind=${isBan(part.top) ? 'ban-box' : isTry(part.top) ? 'try-box' : ''}><${Rows} rows=${part.rows} refs=${refs} /></${Box}>`)}
  ${parts.filter(({ top }) => isCode(top)).map(({ rows }) => html`<details class="code-spot"><summary>코드 위치</summary><${Rows} rows=${rows} refs=${{}} plain /></details>`)}`;
const sum = (parts, test) => parts.filter(({ top }) => test(top)).reduce((all, part) => all + items(part).length, 0);
export const ruleCount = (text) => clean(text).match(/^\s*- R\d+ /gm)?.length ?? 0;
const specFacts = (parts, text) => [['규칙', ruleCount(text)], ['하지 않을 것', sum(parts, isBan)], ['플레이 확인', sum(parts, isTry)]].filter(([, count]) => count > 0);

// ---- 작업 ----

const CHECKS = { 테스트: '자동 시험으로 확인', 유지: '그대로여야 하는 것', 코드: '코드를 읽어 확인', 화면: '화면을 찍어 확인' };
/** 완료 조건을 확인하는 방법끼리 묶는다. list: [{ id, mark, text }] */
export function Conditions({ list, refs }) {
  const kinds = [...new Set([...Object.keys(CHECKS), ...list.map(({ mark }) => mark)])].map((mark) => [mark, list.filter((one) => one.mark === mark)]).filter(([, own]) => own.length > 0);
  return html`<${Box} title="완료 조건" count=${list.length}>${kinds.map(([mark, own]) => html`<h4>${mark && html`<em class=${`tag ${mark === '유지' ? 'keep' : ''}`}>${mark}</em>`}${CHECKS[mark] ?? ''}<small>${own.length}</small></h4><ul>${own.map(({ id, text }) => {
    const [, body, from] = /^([\s\S]*?)(?:\s*\(((?:F\d+[^()]*)?R\d[^()]*)\))?$/.exec(text);
    return html`<${Row} key=${id} row=${{ id, text: body }} refs=${refs} plain tail=${from && html`<small class="from">${/^F/.test(from) ? html`<${Rich} text=${from} refs=${refs} />` : `규칙 ${from}`}</small>`} />`;
  })}</ul>`)}</${Box}>`;
}
const conditionsOf = (part) => items(part).map(({ id, text }) => { const [, mark = '', body = text] = /^\[(.+?)\] ([\s\S]*)$/.exec(text) ?? []; return { id, mark, text: body }; });
const TASK_NAMES = { 범위: '할 일' };
const TaskBody = ({ parts, refs }) => parts.map((part) => (part.name === '완료 조건' && part.rows.every(({ kind }) => kind === 'item') ? html`<${Conditions} list=${conditionsOf(part)} refs=${refs} />`
  : html`<${Box} title=${TASK_NAMES[part.name] ?? (part.name || '내용')} count=${part.rows.every(({ kind }) => kind === 'item') ? part.rows.length : 0}><${Rows} rows=${part.rows} refs=${refs} /></${Box}>`));

// ---- 결정 이유 ----

/** 결정마다 카드 하나. 카드에는 결정이, 그 아래에는 까닭이 온다. */
const Decisions = ({ parts, refs }) => parts.map((part) => html`${part.name && html`<h3 class="deck-name">${part.name}</h3>`}${part.rows.filter(({ kind }) => kind !== 'item').map(({ kind, text }) => (kind === 'head' ? html`<h4>${text}</h4>` : html`<${Text} source=${text} />`))}
  ${items(part).length > 0 && html`<div class="deck">${items(part).map(({ text }) => { const [first, rest] = firstOf(text); return html`<section><b><${Rich} text=${first} refs=${refs} /></b>${rest && html`<p><${Rich} text=${rest} refs=${refs} /></p>`}</section>`; })}</div>`}`);
const TRIED = /^해 본 프로토타입:/;

// ---- 문서 하나 ----

const ROOTS = ['specs', 'tasks', 'design', 'docs'];
export const placeOf = (path) => { const folder = path.split('/').at(-2) ?? ''; return ROOTS.includes(folder) ? '' : folder; };
const conditionCount = (text) => clean(text).match(/^- C\d+ /gm)?.length ?? 0;
const decisionCount = (text) => parse(text).parts.reduce((all, part) => all + items(part).length, 0);
/** 목차의 작은 글자 */
const noteOf = ({ kind, path, text }) => (kind === 'task' ? [front(text, 'id'), `조건 ${conditionCount(text)}`] : [placeOf(path), kind === 'spec' ? `규칙 ${ruleCount(text)}` : `결정 ${decisionCount(text)}`]).filter(Boolean).join(' · ');

/** doc: { path, kind, title, text, old }. bare는 이름이 이미 위에 있는 화면에서 쓴다. tried는 해 본 프로토타입의 주소 */
export function PaperPage({ doc: given, save, refs, task, tried, bare, hidden, scrolled }) {
  const { doc, buttons, writing, changed, source } = useDoc({ doc: given, save });
  const { lead, parts } = parse(source);
  const { kind } = doc;
  const files = listOf(front(doc.text, 'files'));
  const grade = front(doc.text, 'grade');
  const before = listOf(front(doc.text, 'depends'));
  const facts = kind === 'spec' ? specFacts(parts, doc.text).map(([name, count]) => html`<span>${name} <b>${count}</b></span>`)
    : kind === 'task' ? html`${task && html`<${Mark} status=${task.status} />`}${grade && html`<span title=${front(doc.text, 'grade_reason')}>${GRADES[grade] ?? grade}</span>`}${files.length > 0 && html`<span title=${files.join('\n')}>파일 <b>${files.length}</b></span>`}${before.length > 0 && html`<span>선행 작업 <b>${before.join(', ')}</b></span>`}`
      : html`<span>결정 <b>${decisionCount(doc.text)}</b></span>${tried && html`<a class="btn small" href=${tried}><${Icon} of="play" />해 본 프로토타입</a>`}`;
  const hide = kind === 'design' && TRIED.test(lead); // 버튼이나 아래의 한 줄로 보인다.
  return html`<article class=${`leaf ${bare ? 'bare' : ''} ${kind === 'design' ? 'wide-leaf' : ''}`} data-path=${doc.path} hidden=${hidden} onScroll=${scrolled}>
    <header class="paper-head"><div>${!bare && html`<small>${[kind === 'task' && front(doc.text, 'id'), placeOf(doc.path)].filter(Boolean).join(' · ')}</small>`}<h2 title=${doc.path}>${doc.title}</h2></div><span class="row-buttons">${buttons}</span></header>
    ${writing || (changed ? html`<${DiffLines} lines=${lineDiff(doc.old, doc.text)} />` : html`${lead && !hide && html`<p class="paper-lead"><${Rich} text=${lead} refs=${refs} /></p>`}<div class="paper-facts">${facts}</div>${hide && !tried && html`<p class="quiet"><${Rich} text=${lead} refs=${{}} /></p>`}
      ${kind === 'spec' ? html`<${Rules} parts=${parts} refs=${refs} />` : kind === 'task' ? html`<${TaskBody} parts=${parts} refs=${refs} />` : html`<${Decisions} parts=${parts} refs=${refs} />`}`)}</article>`;
}

/** 왼쪽 목차에서 하나씩 골라 읽는다. 좁은 자리에서는 목차가 위의 선택창이 된다. */
export function PaperList({ docs, wanted, saveOf, refs, taskOf, tried }) {
  const box = useRef();
  const [path, setPath] = useState(() => docs.find((doc) => wanted && doc.path.includes(`${wanted}_`))?.path);
  const [part, setPart] = useState();
  const now = docs.find((doc) => doc.path === path) ?? docs[0]; // 다시 쓴 뒤 문서 이름이 바뀌었으면 첫 문서
  const parts = now.kind === 'spec' ? parse(now.text).parts.filter(({ top }) => !isCode(top)) : [];
  const page = () => box.current?.querySelector('.leaf:not([hidden])');
  const pick = (next) => { setPath(next); setPart(undefined); };
  const jump = (name) => { const target = [...page().querySelectorAll('[data-at]')].find((one) => one.dataset.at === name); target?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  /** 지금 읽는 묶음. 맨 아래에 닿으면 마지막 묶음이다. */
  const scrolled = ({ target }) => {
    const spots = [...target.querySelectorAll('[data-at]')];
    const line = target.getBoundingClientRect().top + 90;
    const end = target.scrollTop > 0 && target.scrollTop + target.clientHeight >= target.scrollHeight - 2;
    setPart((end ? spots.at(-1) : spots.findLast((one) => one.getBoundingClientRect().top <= line))?.dataset.at);
  };
  useEffect(() => { box.current?.querySelector('.paper-nav .on')?.scrollIntoView({ block: 'nearest' }); }, [now.path]);
  return html`<div class="paper-list" ref=${box}><select aria-label="문서 선택" value=${now.path} onChange=${(event) => pick(event.target.value)}>${docs.map((doc) => html`<option value=${doc.path}>${doc.title} (${noteOf(doc)})</option>`)}</select>
    <nav class="paper-nav" aria-label="문서 목차">${docs.map((doc) => html`<div key=${doc.path}><button type="button" class=${doc === now ? 'on' : ''} aria-current=${doc === now ? 'true' : undefined} onClick=${() => pick(doc.path)}><b>${doc.title}</b><small>${noteOf(doc)}</small></button>
      ${doc === now && parts.length > 1 && html`<ul>${parts.map(({ name, ...rest }) => html`<li key=${name}><button type="button" class=${(part ?? parts[0].name) === name ? 'on' : ''} onClick=${() => jump(name)}>${name}<small>${items(rest).length || ''}</small></button></li>`)}</ul>`}</div>`)}</nav>
    ${docs.map((doc) => html`<${PaperPage} key=${doc.path} doc=${doc} save=${saveOf?.(doc)} refs=${refs} task=${taskOf?.(doc)} tried=${tried} hidden=${doc !== now} scrolled=${scrolled} />`)}</div>`;
}
