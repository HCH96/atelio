// node app/tests/numbers.mjs <게임 폴더> <게임 번호> [서버 주소]
// 그림에 쓰이는 숫자를 원본(events.jsonl, git)에서 따로 세어 화면이 받은 값과 견준다. 앱의 코드는 불러 쓰지 않는다.
import { readFileSync, readdirSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const [root, game, address = 'http://127.0.0.1:4791'] = process.argv.slice(2); const git=(...a)=>execFileSync('git',['-C',root,...a],{encoding:'utf8',maxBuffer:1e8});
const api=async p=>(await fetch(`${address}/api/game/${encodeURIComponent(game)}/${p}`)).json();
const ev=readFileSync(`${root}/.workflow/events.jsonl`,'utf8').trim().split('\n').map(JSON.parse).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
let bad=0; const same=(name,a,b,slack=0)=>{ const ok=typeof a==='number'?Math.abs(a-b)<=slack:JSON.stringify(a)===JSON.stringify(b); if(!ok) bad++; console.log(ok?'○':'×',name,'| 화면',typeof a==='number'?a:JSON.stringify(a).slice(0,90),'| 원본',typeof b==='number'?b:JSON.stringify(b).slice(0,90)); };
const p=await api('profile/all'), f=await api('features'), g=await api('git'), log=(await api('git/main')).commits, s=await(await fetch(`${address}/api/game/${encodeURIComponent(game)}`)).json();
// 시간: 작업마다 running 상태에서 다음 상태까지. 루프의 것은 루프가 켜진 동안만.
const loops=ev.filter(e=>e.type==='run'&&e.action==='start').map(e=>[Date.parse(e.at),Math.max(...ev.filter(x=>x.run===e.run).map(x=>Date.parse(x.at)))]);
const by=new Map(); for(const e of ev) if(e.type==='state'){ const k=`${e.feature}/${e.task??''}`; by.set(k,[...by.get(k)??[],e]); }
let time=0,human=0; const step={}; for(const list of by.values()) list.forEach((e,i)=>{ const n=list[i+1]; if(!n&&e.state!=='human') return; const a=Date.parse(e.at),b=n?Date.parse(n.at):Date.now(); if(e.state==='human'){human+=b-a;return;} if(e.state!=='running')return; if(['design','spec','split'].includes(e.step))return; const ms=loops.reduce((t,[x,y])=>t+Math.max(0,Math.min(b,y)-Math.max(a,x)),0); time+=ms; step[e.step]=(step[e.step]??0)+ms; });
same('돈 시간(ms)',p.total.time,time,50); for(const r of p.slow.steps) same(`  단계 ${r.name}`,r.time,step[r.id]??0,50); same('루프가 켜진 시간(ms)',p.slow.ran,loops.reduce((t,[x,y])=>t+y-x,0),50); same('내 답 대기가 섞이지 않음',Object.values(p.jobs).reduce((t,j)=>t+j.time,0),time,50);
const ai=ev.filter(e=>e.type==='ai'); const tok=ai.reduce((t,e)=>t+(e.tokens?e.tokens.input+e.tokens.output:0),0); same('토큰',p.total.tokens,tok);
same('단계별 토큰의 합',p.tokens.steps.reduce((t,s)=>t+s.tokens,0),tok); same('걸러낸 문제',p.check.caught,ev.filter(e=>e.type==='result'&&!e.ok&&['check-tests','checks','review'].includes(e.step)).length);
for(const j of p.check.judges) same(`  ${j.name} 실행`,j.runs,ev.filter(e=>e.type==='result'&&e.step===j.id).length);
const task=[...git('log','--format=%H%x02%ct%x02%(trailers:key=Atelio-Task,valueonly,separator=%x2C)','main').trim().split('\n').map(l=>l.split('\x02'))].filter(l=>l[2]);
const back=new Set(git('log','--format=%(trailers:key=Atelio-Revert,valueonly,separator=%x2C)','main').split('\n').filter(Boolean));
const inMain=[...new Set(task.map(l=>l[2]))].filter(t=>!back.has(t)); same('메인에 들어간 작업',s.tasks.filter(t=>t.status==='done').map(t=>t.id).sort(),inMain.sort()); same('합친 작업(프로파일링)',p.total.merged,new Set(ev.filter(e=>e.type==='state'&&e.state==='done'&&inMain.includes(e.task)).map(e=>e.task)).size);
same('메인 커밋 수',log.length,Number(git('rev-list','--count','--first-parent','main'))); same('첫 40개의 파일 수',log.slice(0,40).map(c=>c.files),log.slice(0,40).map(c=>git('show','--format=','--name-only','--first-parent',c.hash).split('\n').filter(Boolean).length));
const starts={}; const opened=new Set(); for(const e of ev) if(e.type==='state'&&e.task){ if(e.state==='done') opened.delete(e.task); else if(e.state==='running'&&!['design','spec','split'].includes(e.step)&&!opened.has(e.task)){ opened.add(e.task); starts[e.task]=Date.parse(e.at);} }
const line=git('log','--first-parent','--format=%H %ct','main').trim().split('\n').map(l=>l.split(' ')); const drawn=log.filter(c=>c.from); same('브랜치가 갈라진 커밋',drawn.map(c=>c.from.slice(0,7)),drawn.map(c=>line.slice(line.findIndex(l=>l[0]===c.hash)+1).find(l=>Number(l[1])*1000<=starts[c.task])?.[0].slice(0,7))); console.log('   그린 브랜치',drawn.length,'개, 살아 있는 브랜치',g.branches.length-1);
same('살아 있는 브랜치',g.branches.slice(1).map(b=>b.name).sort(),git('for-each-ref','--format=%(refname:short)','refs/heads').trim().split('\n').filter(n=>n!=='main').sort());
const feats=f.groups.flatMap(x=>x.features).filter(x=>x.id.startsWith('F')); const specs=git('ls-tree','-r','-z','--name-only','main','docs/specs','docs/design','docs/tasks').split('\0'); same('기능 칸',feats.map(x=>x.id).sort(),[...new Set(specs.flatMap(x=>/\/(F\d+)(?:-\d+)?[^/]*\.md$/.exec(x)?.[1]??[]))].sort()); same('기능마다 끝난 작업',feats.map(x=>x.done),feats.map(x=>inMain.filter(t=>t.startsWith(x.id+'-')).length));
const files=specs.filter(x=>/docs\/tasks\/.*F\d+-\d+/.test(x)); same('선행 작업',s.tasks.map(t=>[t.id,t.depends]).sort(),files.map(x=>{const t=git('show',`main:${x}`);return [/^id: (\S+)/m.exec(t)[1],(/^depends:(.*)$/m.exec(t)?.[1]??'').split(',').map(v=>v.trim()).filter(Boolean)];}).sort());
console.log(bad?`다른 것 ${bad}개`:'모두 같음');
process.exitCode = bad ? 1 : 0;
