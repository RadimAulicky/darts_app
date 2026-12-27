// Serves the app and drives it in the installed Chrome.
const {chromium}=require('playwright-core'),http=require('http'),fs=require('fs'),path=require('path');
const T={html:'text/html',js:'text/javascript',css:'text/css'},dir=path.join(__dirname,'../..'),shots=path.join(__dirname,'shots');
exports.run=async(port,fn)=>{const srv=http.createServer((q,r)=>{const f=dir+(q.url=='/'?'/index.html':q.url);if(!fs.existsSync(f)){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':T[f.split('.').pop()]});r.end(fs.readFileSync(f))}).listen(port);
const b=await chromium.launch({channel:'chrome'}),errs=[];
const mk=async(w,h,init,o={})=>{const c=await b.newContext({viewport:{width:w,height:h},...o}),p=await c.newPage();p.on('pageerror',e=>errs.push(e.message));if(init)await p.addInitScript(init);await p.goto(`http://localhost:${port}/`,{waitUntil:'domcontentloaded'});
p.setDefaultTimeout(15000);const shot=p.screenshot.bind(p);p.screenshot=o=>shot({...o,path:path.join(shots,o.path)});
p.ready=()=>p.waitForFunction(()=>!document.querySelector('#target').classList.contains('wait')&&document.querySelector('#target').textContent!='…');
p.t=s=>p.textContent(s);p.doc=()=>p.evaluate(()=>JSON.parse(localStorage.sipky2));
p.tap=async(x,y)=>{await p.evaluate(()=>document.querySelector('#board').scrollIntoView({block:'center'}));const q=await p.evaluate(([x,y])=>{const m=new DOMPoint(x,-y).matrixTransform(document.querySelector('#board').getScreenCTM());return[m.x,m.y]},[x,y]);await p.mouse.move(...q);await p.mouse.down();await p.mouse.up()};
p.top=()=>p.evaluate(()=>scrollTo(0,0));return p};
let ok=0,bad=0;const is=(n,a,b)=>{if(JSON.stringify(a)===JSON.stringify(b))ok++;else{bad++;console.log('FAIL',n,'got',JSON.stringify(a),'want',JSON.stringify(b))}};
try{await fn({mk,is})}catch(e){bad++;console.log(e.message.split('\n').slice(0,6).join('\n'))}
is('page errors',errs,[]);console.log(port,ok,'passed',bad,'failed');await b.close();srv.close();if(bad)process.exitCode=1};
