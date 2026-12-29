// 린터. 안 쓰는 변수와, 선언하지 않았거나 잘못 적은 이름을 찾는다. src/의 모듈을 하나씩 읽고 실행하지는 않는다.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// 문법 분석은 Node 안에 든 acorn으로 한다. 이 옵션이 있어야 불러올 수 있어 옵션을 붙여 자신을 다시 실행한다.
if (!process.execArgv.includes('--expose-internals')) process.exit(spawnSync(process.execPath, ['--expose-internals', fileURLToPath(import.meta.url)], { stdio: 'inherit' }).status ?? 1);
const { parse } = createRequire(import.meta.url)('internal/deps/acorn/acorn/dist/acorn');

/** 브라우저가 주는 이름. 여기 없는 것은 window.이름으로 적으면 된다. name, event, status처럼 변수와 헷갈리는 것은 뺐다. */
const BROWSER = `window document navigator location history screen localStorage sessionStorage indexedDB console performance crypto matchMedia getComputedStyle
  setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame requestIdleCallback queueMicrotask structuredClone fetch alert confirm prompt atob btoa
  addEventListener removeEventListener dispatchEvent innerWidth innerHeight devicePixelRatio scrollX scrollY scrollTo getSelection createImageBitmap speechSynthesis
  Event CustomEvent EventTarget KeyboardEvent MouseEvent PointerEvent TouchEvent WheelEvent AbortController AbortSignal MessageChannel BroadcastChannel Worker WebSocket
  Element HTMLElement HTMLCanvasElement HTMLImageElement HTMLInputElement HTMLButtonElement SVGElement Node Document DocumentFragment DOMParser DOMRect DOMPoint DOMMatrix
  Image ImageData ImageBitmap OffscreenCanvas CanvasRenderingContext2D CanvasGradient CanvasPattern Path2D WebGLRenderingContext WebGL2RenderingContext GPUBufferUsage GPUTextureUsage
  Audio AudioContext OfflineAudioContext AudioBuffer GainNode OscillatorNode SpeechSynthesisUtterance URL URLSearchParams Blob File FileReader FormData Headers Request Response
  TextEncoder TextDecoder MutationObserver ResizeObserver IntersectionObserver FontFace Gamepad Notification CSS Option arguments`.split(/\s+/);
const GIVEN = new Set([...BROWSER, ...vm.runInNewContext('Object.getOwnPropertyNames(globalThis)')]);

/** 파일 하나에서 찾은 것 */
function look(file) {
  let tree;
  try {
    tree = parse(readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, locations: true });
  } catch (error) { return [`${file}:${error.loc?.line ?? 1} 문법 오류: ${error.message}`]; }
  const declared = [];
  const uses = [];
  const inner = (up, isFunction = false) => ({ up, isFunction, names: new Map() });
  const roomOf = (scope) => (scope.isFunction ? scope : roomOf(scope.up));
  const define = (id, scope, report) => {
    if (scope.names.has(id.name)) return;
    const variable = { name: id.name, line: id.loc.start.line, read: false };
    scope.names.set(id.name, variable);
    if (report && !id.name.startsWith('_')) declared.push(variable);
  };
  const use = (id, scope, how = 'read') => uses.push({ name: id.name, line: id.loc.start.line, scope, how });

  /** 구조 분해를 풀어 이름마다 leaf를 부른다. 기본값과 계산한 키는 읽는 코드다. */
  function pattern(node, scope, leaf, report = true) {
    if (!node) return;
    if (node.type === 'Identifier') leaf(node, report);
    else if (node.type === 'AssignmentPattern') { pattern(node.left, scope, leaf, report); visit(node.right, scope); }
    else if (node.type === 'RestElement') pattern(node.argument, scope, leaf, report);
    else if (node.type === 'ArrayPattern') for (const one of node.elements) pattern(one, scope, leaf, report);
    else if (node.type === 'ObjectPattern') {
      // const { 뺄것, ...나머지 } = 값: 나머지를 얻으려고 적은 이름은 안 써도 된다.
      const rest = node.properties.some(({ type }) => type === 'RestElement');
      for (const one of node.properties) {
        if (one.type === 'RestElement') { pattern(one, scope, leaf, report); continue; }
        if (one.computed) visit(one.key, scope);
        pattern(one.value, scope, leaf, report && !rest);
      }
    } else visit(node, scope);
  }
  const all = (nodes, scope) => { for (const one of nodes) visit(one, scope); };
  function body(node, scope, own) {
    const room = inner(scope, true);
    if (own) define(own, room, false);
    for (const one of node.params) pattern(one, room, (id) => define(id, room, false));
    if (node.body.type === 'BlockStatement') all(node.body.body, room); else visit(node.body, room);
  }
  function variables(node, scope, report) {
    const room = node.kind === 'var' ? roomOf(scope) : scope;
    for (const { id, init } of node.declarations) { pattern(id, scope, (one, fine) => define(one, room, report && fine)); visit(init, scope); }
  }
  function declaration(node, scope, report) {
    if (node.type === 'VariableDeclaration') variables(node, scope, report);
    else if (node.type === 'FunctionDeclaration') { if (node.id) define(node.id, scope, report); body(node, scope); }
    else if (node.type === 'ClassDeclaration') { if (node.id) define(node.id, scope, report); visit(node.superClass, scope); visit(node.body, scope); }
    else visit(node, scope);
  }
  function visit(node, scope) {
    if (!node) return;
    switch (node.type) {
      case 'Identifier': use(node, scope); return;
      case 'VariableDeclaration': case 'FunctionDeclaration': case 'ClassDeclaration': declaration(node, scope, true); return;
      case 'FunctionExpression': case 'ArrowFunctionExpression': body(node, scope, node.id); return;
      case 'ClassExpression': { const room = inner(scope); if (node.id) define(node.id, room, false); visit(node.superClass, room); visit(node.body, room); return; }
      case 'ImportDeclaration': for (const { local } of node.specifiers) define(local, scope, true); return;
      case 'ExportNamedDeclaration': if (node.declaration) declaration(node.declaration, scope, false); else if (!node.source) for (const { local } of node.specifiers) use(local, scope); return;
      case 'ExportDefaultDeclaration': declaration(node.declaration, scope, false); return;
      case 'ExportAllDeclaration': case 'MetaProperty': case 'BreakStatement': case 'ContinueStatement': return;
      case 'LabeledStatement': visit(node.body, scope); return;
      case 'MemberExpression': visit(node.object, scope); if (node.computed) visit(node.property, scope); return;
      case 'Property': case 'MethodDefinition': case 'PropertyDefinition': if (node.computed) visit(node.key, scope); visit(node.value, scope); return;
      case 'UnaryExpression': if (node.operator === 'typeof' && node.argument.type === 'Identifier') use(node.argument, scope, 'maybe'); else visit(node.argument, scope); return;
      case 'AssignmentExpression': if (node.operator === '=') pattern(node.left, scope, (id) => use(id, scope, 'write')); else visit(node.left, scope); visit(node.right, scope); return;
      case 'CatchClause': { const room = inner(scope); pattern(node.param, room, (id) => define(id, room, false)); visit(node.body, room); return; }
      case 'ForInStatement': case 'ForOfStatement': {
        const room = inner(scope);
        if (node.left.type === 'VariableDeclaration') variables(node.left, room, false); else pattern(node.left, room, (id) => use(id, room, 'write'));
        visit(node.right, room); visit(node.body, room); return;
      }
      case 'BlockStatement': case 'ForStatement': case 'SwitchStatement': scope = inner(scope); break;
      case 'StaticBlock': scope = inner(scope, true); break;
    }
    for (const value of Object.values(node)) for (const one of Array.isArray(value) ? value : [value]) if (typeof one?.type === 'string') visit(one, scope);
  }
  all(tree.body, inner(undefined, true));

  const found = [];
  for (const { name, line, scope, how } of uses) {
    let at = scope;
    while (at && !at.names.has(name)) at = at.up;
    if (at) { if (how !== 'write') at.names.get(name).read = true; } else if (how !== 'maybe' && !GIVEN.has(name)) found.push({ line, text: `선언하지 않은 이름: ${name}. 브라우저 기능이면 window.${name}` });
  }
  for (const { name, line, read } of declared) if (!read) found.push({ line, text: `안 쓰는 변수: ${name}` });
  return found.sort((a, b) => a.line - b.line).map(({ line, text }) => `${file}:${line} ${text}`);
}

const files = existsSync('src') ? readdirSync('src', { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && /\.m?js$/.test(entry.name)).map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/')) : [];
const found = files.flatMap(look);
if (found.length > 0) {
  console.error(`고칠 것\n${found.join('\n')}`);
  process.exitCode = 1;
}
