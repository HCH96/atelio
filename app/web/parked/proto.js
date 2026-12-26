// 새 게임으로 만들 때만 쓰던 부분. 회의 밖에서 아이디어를 해 보는 화면이 없어져서 지금은 쓰지 않는다. 나머지는 app/web/proto.js에 있다.
/** 새 게임으로 만들 때만 무엇으로 만들지 묻는다. */
function Real({ picked, pick, title, make, cancel }) {
  const { data, error } = useData('start');
  const [name, setName] = useState(title);
  if (!data) return html`<p class="quiet">${error ?? '깔린 엔진을 찾는 중'}</p>`;
  const engine = data.engines.find(({ id }) => id === picked?.engine) ?? data.engines[0];
  const version = picked?.version ?? engine.versions[0]?.id;
  const cannot = engine.missing && engine.versions.length === 0;
  return html`<form class="real" onSubmit=${(event) => event.preventDefault()}><h3>무엇으로 만들까요?</h3><${Engines} engines=${data.engines} engine=${engine.id} version=${version} pick=${(id, next) => pick({ engine: id, version: next })} />
    <label><b>게임 이름</b><input type="text" value=${name} onFocus=${(event) => event.target.select()} onInput=${(event) => setName(event.target.value)} /></label>
    <div class="row-buttons"><${Button} kind="main" disabled=${Boolean(cannot) || !name.trim()} run=${() => make(name.trim(), { engine: engine.id, version })}>만들고 기획하기</${Button}><${Button} run=${cancel}>그만두기</${Button}></div></form>`;
}
