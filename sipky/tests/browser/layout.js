require('./lib').run(8133,async({mk,is})=>{
const go=async(w,h,f)=>{const p=await mk(w,h);await p.ready();await p.click('#new');for(const n of ['Petr','Eva']){await p.fill('#setup-name',n);await p.click('#setup-add button')}await p.click('#start');await p.ready();
for(let i=0;i<7;i++){await p.tap(i*4-10,95);await p.ready()}await p.top();await p.screenshot({path:f+'.png',fullPage:true});
is(f+' overflow',await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=0,true);
await p.click('#tab-players');await p.waitForTimeout(300);await p.screenshot({path:f+'p.png',fullPage:true});
is(f+' group shown',await p.isVisible('#group'),true);is(f+' game hidden',await p.isVisible('#game'),false);return p};
await go(1280,760,'l1');await go(1700,950,'l2');await go(720,800,'l3');const p=await go(390,844,'l4');
await p.setViewportSize({width:1000,height:700});await p.waitForFunction(()=>document.querySelector('#group').parentElement.id==='boardbox',null,{timeout:5000}).catch(()=>{});is('moves on resize',await p.evaluate(()=>document.querySelector('#group').parentElement.id),'boardbox');
});
