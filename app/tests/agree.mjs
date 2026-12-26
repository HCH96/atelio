// 목록과 상세가 같은 말을 하는지 견준다. node app/tests/agree.mjs <게임들이 있는 폴더> <게임> [서버]
const [, , HOME, GAME, SERVER = 'http://127.0.0.1:4791/'] = process.argv;
const A=`${SERVER}api/`; const get=async p=>(await fetch(A+p)).json();
import { execFileSync } from 'node:child_process'; import { readFileSync } from 'node:fs';
for (const g of [GAME]) {
  const p=x=>`game/${g}/${x}`, root=`${HOME}/${g}`, bad=[]; let n=[0,0,0];
  const cs=(await get(p('git/main'))).commits;
  for (const c of cs){ const d=await get(p('commit/'+c.hash)); n[0]++; const real=execFileSync('git',['-C',root,'show','--first-parent','-m','--name-only','--format=','-M',c.hash],{encoding:'utf8'}).split('\n').filter(Boolean).length; if(!(c.files===d.files.length&&d.files.length===real)) bad.push(['파일 수',c.hash.slice(0,7),'목록 '+c.files,'상세 '+d.files.length,'git '+real]); }
  const f=await get(p('features')); const all=[]; JSON.stringify(f,(k,v)=>{ if(v&&typeof v==='object'&&'total' in v&&v.id) all.push(v); return v; });
  for (const o of all){ const d=await get(p('feature/'+o.id)); n[1]++; if(!(o.total===d.total&&d.total===d.tasks.length)) bad.push(['작업 수',o.id,`목록 ${o.total}`,`머리 ${d.total}`,`탭 ${d.tasks.length}`]); }
  const s=await get('game/'+g); const kinds={};
  for (const t of s.tasks){ const d=await get(p('task/'+t.id)); n[2]++; for(const x of d.steps) kinds[x.step]=(kinds[x.step]??0)+1; if(n[2]===1) console.log('예:',t.id,d.steps.map(x=>x.step+(x.ok?'':'×')).join(' → ')); }
  const raw={}; for(const l of readFileSync(root+'/.workflow/events.jsonl','utf8').split('\n').filter(Boolean)){const e=JSON.parse(l); if(e.type==='result') raw[e.step]=(raw[e.step]??0)+1;}
  console.log(g,'커밋',n[0],'기능',n[1],'작업',n[2],'어긋남',bad.length,JSON.stringify(bad.slice(0,15))); console.log(' 화면의 단계',JSON.stringify(kinds),'\n 기록의 단계',JSON.stringify(raw));
}
