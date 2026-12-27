require('./lib').run(8131,async({mk,is})=>{
let p=await mk(390,844);await p.ready();is('fresh',await p.inputValue('#left'),'501');
await p.click('#new');await p.screenshot({path:'n0.png'});
for(const n of ['Petr','<b>Eva</b>'])
 {await p.fill('#setup-name',n);await p.click('#setup-add button')}
await p.fill('#setup-name','petr');await p.click('#setup-add button');is('dup',await p.t('#setup-note'),'There is already a player called petr.');
await p.click('#starts [data-v="301"]');await p.screenshot({path:'n1.png'});await p.click('#start');await p.ready();
is('seats',await p.locator('#seats label').count(),3);
console.log(await p.t('#say'),await p.t('#target'),'|',await p.t('#odds-line'));
await p.tap(0,103);await p.ready();await p.tap(3,60);await p.ready();
let d=await p.doc();is('me tracked',d['p-me'].throws.length,2);is('spot kept',[d.state.game.darts[0].x,d.state.game.darts[0].y],[0,103]);
await p.top();await p.screenshot({path:'n2.png'});
await p.click('#visit [data-i="0"]');is('left out',(await p.doc())['p-me'].throws.length,1);await p.click('#visit [data-i="0"]');is('back in',(await p.doc())['p-me'].throws.length,2);
await p.click('#aim [data-v=none]');await p.tap(3,60);await p.ready();is('unsure not tracked',(await p.doc())['p-me'].throws.length,2);
is('next is Petr',await p.t('#left-l'),'Petr');is('my left',await p.inputValue('#seats [data-i="0"]'),'201');
console.log(await p.t('#say'),await p.t('#target'),'|',await p.t('#odds-line'),'|',await p.t('#visit-note'),'|',await p.t('#aim-l'));
await p.click('#aim [data-v=spot]');is('asks',await p.t('#target'),'Tap it');await p.top();await p.screenshot({path:'n3.png'});await p.tap(2,101);await p.ready();
is('target',await p.t('#aim [data-v=spot]'),'Treble 20');await p.tap(10,103);await p.ready();
d=await p.doc();const petr=Object.keys(d).find(k=>d[k].name==='Petr');const t=d[petr].throws[0];is('petr dart',Math.abs(t.dx-10)<.6&&Math.abs(t.dy)<.6,true);is('no count for me',d['p-me'].throws.length,2);
await p.top();await p.screenshot({path:'n4.png'});
await p.click('#undo');await p.ready();is('undo untracks',(await p.doc())[petr].throws.length,0);is('undo left',await p.inputValue('#left'),'301');
await p.click('#total-toggle');await p.fill('#total-pts','179');await p.click('#total button');is('impossible',(await p.t('#note')).includes('three darts'),true);
await p.fill('#total-pts','100');await p.click('#total button');await p.ready();is('Eva up, escaped',await p.t('#left-l'),'<b>Eva</b>');is('petr 201',await p.inputValue('#seats [data-i="1"]'),'201');
await p.fill('#seats [data-i="1"]','40');await p.press('#seats [data-i="1"]','Enter');await p.ready();is('corrected',await p.inputValue('#seats [data-i="1"]'),'40');
await p.click('#miss');await p.click('#miss');await p.click('#miss');await p.ready();is('me again',await p.t('#left-l'),'You');
await p.fill('#left','19');await p.press('#left','Enter');await p.ready();console.log('19 v 40:',await p.t('#target'),await p.t('#odds-line'));
await p.tap(-41,-127);is('win',await p.t('#target'),'You win');await p.top();await p.screenshot({path:'n5.png'});
d=await p.doc();let r=Object.keys(d).filter(k=>k.startsWith('r-')&&!d[k].removed);is('one result',r.length,1);is('winner',d[r[0]].win,'me');
await p.click('#undo');await p.ready();d=await p.doc();is('result withdrawn',Object.keys(d).filter(k=>k.startsWith('r-')&&!d[k].removed).length,0);
await p.click('#aim [data-v=marker]');await p.tap(-41,-127);
await p.click('#tab-players');await p.waitForTimeout(400);await p.screenshot({path:'n6.png',fullPage:true});
is('row',(await p.t('#everyone tr:has-text("Me")')).includes('1 of 1'),true);
await p.click('#who button:has-text("Petr")');for(let i=0;i<12;i++)await p.tap(Math.cos(i*2)*(10+i),Math.sin(i*2)*(8+i));is('petr measured',(await p.doc())[petr].source,'measured');
await p.waitForTimeout(300);await p.top();await p.screenshot({path:'n7.png',fullPage:true});
await p.fill('#name','Me');await p.press('#name','Enter');is('dup name',await p.t('#note'),'There is already a player called Me.');
await p.fill('#name','Péťa');await p.press('#name','Enter');is('renamed',await p.t('#cal-title'),'Péťa');
await p.click('#tab-play');await p.click('#again');await p.ready();is('rotated',await p.t('#left-l'),'Péťa');
await p.click('#tab-players');is('cannot remove',await p.isDisabled('#remove'),true);
await p.click('#tab-play');await p.click('#new');await p.click('#pick button:has-text("Péťa")');await p.click('#start');await p.ready();
await p.click('#tab-players');await p.click('#who button:has-text("Péťa")');await p.click('#remove');await p.click('#remove');is('removed',await p.locator('#who button').count(),3);is('history keeps name',(await p.t('#results')).includes('Petr'),true);
await p.reload();await p.ready();is('reload',await p.locator('#seats label').count(),2);
for(const w of [360,390,700,1280]){await p.setViewportSize({width:w,height:800});for(const v of ['#tab-play','#tab-players']){await p.click(v);is('no overflow '+w+v,await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=0,true)}}
await p.click('#tab-play');await p.setViewportSize({width:1280,height:900});await p.waitForTimeout(300);await p.screenshot({path:'n8.png',fullPage:true});
});
