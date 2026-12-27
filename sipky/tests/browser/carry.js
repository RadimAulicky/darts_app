require('./lib').run(8132,async({mk,is})=>{
const thr=n=>Array.from({length:n},(_,i)=>({dx:Math.cos(i)*15,dy:Math.sin(i)*15}));
const v1=(at,x={})=>({at,doubleOut:false,must:false,heat:false,learn:false,throws:thr(24),source:'measured',half:24,target:62,versus:false,rival:'same',game:{from:501,visitStart:441,left:421,darts:[20],hand:2,log:[{d:[20,20,20],f:501,t:441,b:false}],thrown:4},...x});
const db=(docs,o={})=>`window.__db=JSON.parse(sessionStorage.db||${JSON.stringify(JSON.stringify(docs))});window.__cb=null;window.__w=[];window.__snap=c=>({metadata:{fromCache:!!c},docs:Object.entries(__db).map(([id,v])=>({id,exists:true,data:()=>JSON.parse(JSON.stringify(v))}))});
window.claude={use:async n=>n=='user'?{id:async()=>'u1'}:{collection:p=>({onSnapshot:f=>{__cb=f;${o.cache?'f({metadata:{fromCache:true},docs:[]});':''}setTimeout(()=>f(__snap()),${o.wait||300})},doc:id=>({set:async v=>{__w.push(id);__db[id]=v;sessionStorage.db=JSON.stringify(__db);__cb(__snap())}})})}};`;
// 1. only this browser had data
let p=await mk(390,844,`localStorage.sipky??=${JSON.stringify(JSON.stringify(v1(1000)))}`);await p.ready();
is('left',await p.inputValue('#left'),'421');let d=await p.doc();is('darts',d['p-me'].throws.length,24);is('visit',await p.t('#visit strong'),'20');is('old copy kept',await p.evaluate(()=>JSON.parse(localStorage.sipky).throws.length),24);
// 2. new device, cloud holds the old document
p=await mk(390,844,db({state:v1(5000)},{cache:true}));await p.waitForFunction(()=>document.querySelector('#left').value==='421');await p.ready();d=await p.doc();is('cloud darts',d['p-me'].throws.length,24);
await p.waitForTimeout(1500);let c=await p.evaluate(()=>__db);is('cloud converted',[c.state.v,c['p-me']?.throws.length],[2,24]);is('writes once each',await p.evaluate(()=>__w),['backup-v1','p-me','state']);is('backup',c['backup-v1'].throws.length,24);is('saved',(await p.evaluate(()=>document.querySelector('#saved').textContent)).startsWith('Saved to your account'),true);
await p.reload();await p.ready();await p.waitForTimeout(1200);is('no writes after reload',await p.evaluate(()=>__w),[]);
// 3. old game against an opponent, their turn
p=await mk(390,844,`localStorage.sipky??=${JSON.stringify(JSON.stringify(v1(1000,{versus:true,rival:'League',learn:true,game:{from:501,visitStart:441,left:441,them:501,turn:'them',darts:[],hand:3,log:[{d:[20,20,20],f:501,t:441,b:false}],thrown:3}})))}`);await p.ready();
is('opponent up',[await p.t('#left-l'),await p.inputValue('#left'),await p.inputValue('#seats [data-i="0"]')],['Opponent','501','441']);
// 4. a dart marked on a new device before the first load is added, not lost and not overwriting
p=await mk(390,844,db({state:v1(5000)},{wait:2500}));await p.click('#tab-players');await p.tap(5,5);await p.waitForTimeout(3600);d=await p.doc();is('merged',d['p-me'].throws.length,25);is('merged in cloud',await p.evaluate(()=>__db['p-me'].throws.length),25);is('game from cloud',d.state.game.seats[0].left,421);
// 5. a change from another device shows up
await p.evaluate(()=>{__db['p-x']={at:Date.now(),id:'x',name:'Karel',throws:[],source:'estimate',half:24,mode:'marker'};__cb(__snap())});is('remote friend',await p.locator('#who button:has-text("Karel")').count(),1);
// 6. no workers; double out
p=await mk(1280,900,'window.Worker=function(){throw 1}');await p.ready();is('inline',await p.t('#target'),'Treble 19');await p.fill('#left','40');await p.press('#left','Enter');await p.click('#outs [data-v=double]');await p.ready();is('d20',await p.t('#target'),'Double 20');
await p.click('#pad-toggle');await p.click('#mult [data-v="20"]');await p.click('#nums [data-n="20"]');is('finished',await p.t('#say'),'Finished');
// 7. four players, time to first answer
p=await mk(390,844);await p.ready();await p.click('#new');for(const n of ['A','B','C']){await p.fill('#setup-name',n);await p.click('#setup-add button')}await p.click('#start');await p.click('#tab-players');
for(const [n,h] of [['A',8],['B',14],['C',45]]){await p.click(`#who button:text-is("${n}")`);await p.click(`#presets [data-v="${h}"]`)}
let t=Date.now();await p.click('#tab-play');await p.ready();console.log('4 different players first answer',Date.now()-t,'ms');t=Date.now();await p.tap(0,103);await p.ready();console.log('next dart',Date.now()-t,'ms');
});
