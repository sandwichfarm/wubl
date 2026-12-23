import assert from 'node:assert/strict';
import { signedFixture } from './resolve.mjs';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname,join,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileDir,launch,ready,starter,exportScene } from './session.mjs';

const mode=process.argv.includes('--web')?'web':'desktop';
const simulated=process.argv.includes('--test-clock');
const dir=resolve(process.env.WUBL_EVIDENCE || 'test-results/native',mode);
const profile=profileDir();
mkdirSync(dir,{recursive:true});
let session;
let origin;
try {
  session=await launch(mode,{simulated,profile});
  const {page,info,errors}=session;
  origin=new URL(page.url()).origin;
  await ready(page,16);
  await page.evaluate(()=>document.fonts.ready);
  await page.evaluate(()=>window.__wubl.seek(56*3840));
  await page.keyboard.press('Space');
  await page.waitForFunction(()=>window.__wubl.playing && Math.max(...window.__wubl.meters.master)>0.01);
  const frame=await page.evaluate(()=>window.__wubl.studio.audibleFrame);
  await page.waitForFunction(f=>window.__wubl.studio.audibleFrame>f+48000,frame);
  await page.keyboard.press('Space');
  await page.waitForFunction(()=>!window.__wubl.playing);
  await page.waitForTimeout(300);
  await page.screenshot({path:join(dir,'timeline.png'),scale:'css'});
  const globals=await page.evaluate(()=>({
    node:typeof window.require,bridge:typeof window.wublAudio,
    webMixer:performance.getEntriesByType('resource').some(r=>/\/mixer-[^/]+\.wasm$/.test(r.name)),
    ctx:!!window.__wubl.studio.ctx,callbacks:window.__wubl.studio.audio.diagnostics?.callbacks,
    masks:[...document.querySelectorAll('iframe[data-instance]')].map(f=>f.sandbox.value),
  }));
  assert.equal(globals.node,'undefined');
  assert.equal(globals.bridge,mode==='desktop'?'object':'undefined');
  assert.equal(globals.webMixer,mode==='web');
  assert.equal(globals.ctx,mode==='web');
  if(mode==='desktop')assert.ok(globals.callbacks>0);
  assert.deepEqual(globals.masks,Array(16).fill('allow-scripts'));
  const child=await (await page.locator('iframe[data-instance]').first().elementHandle()).contentFrame();
  const isolated=await child.evaluate(async url=>{
    let parentDenied=false;
    try{void parent.wublAudio;}catch{parentDenied=true;}
    let network=false;
    try{await fetch(url,{mode:'no-cors'});network=true;}catch{}
    return [self.origin,typeof window.require,typeof window.wublAudio,parentDenied,network];
  },origin+'/');
  assert.deepEqual(isolated,['null','undefined','undefined',true,false]);
  if(mode==='desktop'){
    // Connect an agent: the local MCP endpoint, through the real preload and IPC relay.
    assert.equal(await page.evaluate(()=>typeof window.wublAgent+':'+('modelContext' in document)),'object:false');
    // Copy and paste: the Edit menu (⌘C ⌘V…) and the edit commands behind the studio's right-click menu.
    const edit=await session.app.evaluate(({Menu})=>Menu.getApplicationMenu().items.find(i=>i.label==='Edit')?.submenu.items.map(i=>i.role).filter(Boolean));
    for(const role of ['undo','redo','cut','copy','paste','selectall'])assert.ok(edit.includes(role),'Edit menu: '+role);
    assert.equal(await page.evaluate(()=>window.wublEdit.run('reload').then(()=>'ran',()=>'refused')),'refused');
    await page.evaluate(()=>window.__wubl.setLayout(l=>({...l,right:{open:true,view:'agent'}})));
    await page.locator('[data-agent] details.set summary',{hasText:'CONNECT AN AGENT'}).click();
    await page.locator('[data-mcp-on]').click();
    await page.locator('[data-agent] button',{hasText:'SHOW'}).last().click();
    const token=(await page.locator('[data-token]').textContent()).trim();
    const url=(await page.locator('[data-agent] code',{hasText:'/mcp'}).first().textContent()).trim();
    const rpc=async(id,method,params)=>(await fetch(url,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id,method,params})})).json();
    assert.equal((await rpc(1,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'smoke',version:'1'}})).result.serverInfo.name,'wubl');
    // Every tool the studio defines (apps/studio/src/agent/tools*.ts), no more and no fewer.
    const src=resolve(dirname(fileURLToPath(import.meta.url)),'../../studio/src/agent');
    const defined=readdirSync(src).filter(f=>/^tools.*\.ts$/.test(f)).flatMap(f=>[...readFileSync(join(src,f),'utf8').matchAll(/^\s{4}name: '([a-z_]+)',$/gm)].map(m=>m[1]));
    assert.ok(defined.length>=12);
    assert.deepEqual((await rpc(2,'tools/list',{})).result.tools.map(t=>t.name).sort(),[...new Set(defined)].sort());
    const got=await rpc(3,'tools/call',{name:'get_session',arguments:{}});
    assert.equal(got.result.isError,false);
    assert.equal(JSON.parse(got.result.content[0].text).tracks.length,8);
    await page.evaluate(()=>window.__wubl.togglePlay());
    await page.waitForFunction(()=>window.__wubl.playing && Math.max(...window.__wubl.meters.master)>0.01);
    const live=await rpc(4,'tools/call',{name:'listen_live',arguments:{seconds:1,track:1}});
    assert.equal(live.result.isError,false);
    const pcm=live.result.content.find(c=>c.type==='audio');
    assert.equal(pcm?.mimeType,'audio/wav');
    const wav=Buffer.from(pcm.data,'base64');
    assert.equal(wav.toString('ascii',0,4),'RIFF');
    assert.equal(wav.readUInt16LE(22),2);
    assert.equal(wav.readUInt32LE(24),48000);
    assert.equal(wav.readUInt32LE(40),48000*4);
    assert(new Int16Array(wav.buffer,wav.byteOffset+44,48000*2).some(n=>Math.abs(n)>200),'native strip capture has signal');
    assert(await page.evaluate(()=>window.__wubl.playing));
    await page.evaluate(()=>window.__wubl.togglePlay());
    assert.equal((await fetch(url,{method:'POST',headers:{Origin:'https://example.org',Authorization:`Bearer ${token}`},body:'{}'})).status,403);
    await page.locator('[data-agent] .seg button',{hasText:'OFF'}).first().click();
    await page.evaluate(()=>window.__wubl.setLayout(l=>({...l,right:{open:true,view:null}})));
  }
  await signedFixture(page);
  await starter(page);
  await page.evaluate(()=>window.__wubl.launchScene(1));
  await page.waitForFunction(()=>window.__wubl.tracks[0].slot===1 && Math.max(...window.__wubl.meters.master)>0.01);
  await page.keyboard.press('Space');
  await page.waitForFunction(()=>!window.__wubl.playing);
  const a=await exportScene(page),b=await exportScene(page);
  assert.equal(a.sha,b.sha);
  await page.evaluate(()=>window.__wubl.launchScene(1));
  await page.waitForFunction(()=>window.__wubl.playing && Math.max(...window.__wubl.meters.master)>0.01);
  await page.evaluate(()=>{
    const s=window.__wubl;
    s.track=4; s.scene=1; s.addDevice('prism',4); s.createClip(4,1);
    s.setClipNotes(4,1,()=>[57,60,64].map(pitch=>({pitch,vel:0.6,dur:1700,tick:0})));
    s.deviceSlot=0;
    s.setLayout(l=>({...l,bottom:{open:true,view:'chain',max:false}}));
    s.savePreset('Native smoke');
  });
  await ready(page,8);
  const id=await page.evaluate(()=>window.__wubl.devices.find(d=>d.kind==='prism').instanceId);
  await page.locator('[data-card-win="'+id+'"]').click();
  await page.locator('[data-window="'+id+'"]').waitFor();
  await page.waitForTimeout(900);
  await page.screenshot({path:join(dir,'prism.png'),scale:'css'});
  await page.keyboard.press('Space');
  assert.deepEqual(errors,[]);
  const report={mode,version:session.version,...info,frame,globals,isolated,export:a};
  if(mode==='desktop'){
    await session.close();
    session=await launch(mode,{simulated,profile});
    assert.equal(new URL(session.page.url()).origin,origin);
    await ready(session.page,8);
    assert.ok(await session.page.evaluate(()=>window.__wubl.project.name==='first wubl'&&!!window.__wubl.userPresets['NATIVE SMOKE']));
    assert.deepEqual(session.errors,[]);
    report.reopened=true;
    if(simulated){
      // Exercise Cancel without asking for access to a runner's microphone.
      await session.app.evaluate(({dialog})=>{
        dialog.showMessageBox=async()=>({response:0,checkboxChecked:false});
      });
      const result=await session.page.evaluate(async()=>{
        const s=window.__wubl;
        return [await s.armLive(),s.live,s.studio.liveStats()];
      });
      assert.deepEqual(result,[false,'denied',null]);
      await session.page.reload();
      await ready(session.page,8);
      await session.page.waitForFunction(()=>window.__wubl.audioRunning && window.__wubl.studio.audio.driver==='simulated');
      assert.deepEqual(session.errors,[]);
      report.deniedAndReloaded=true;
      // Enable: the simulated input takes 1.5 s to open (longer than a stalled engine may hold up the studio's blocks)
      // and then plays a 440 Hz tone at -6 dBFS. The engine must stay up and the tone must arrive as live input.
      await session.app.evaluate(({dialog,systemPreferences})=>{
        dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});
        systemPreferences.askForMediaAccess=async()=>true;
      });
      await session.page.keyboard.press('Space');
      await session.page.keyboard.press('5');
      await session.page.waitForFunction(()=>window.__wubl.live!=='pending'&&window.__wubl.live!=='off',null,{timeout:15000});
      let level=0;
      for(let i=0;i<10;i++){ level=Math.max(level,await session.page.evaluate(()=>window.__wubl.studio.liveLevel)); await session.page.waitForTimeout(100); }
      const armed=await session.page.evaluate(()=>({live:window.__wubl.live,error:window.__wubl.liveError,audioError:window.__wubl.audioError,running:window.__wubl.audioRunning}));
      assert.deepEqual({...armed,heard:level>0.3},{live:'on',error:'',audioError:'',running:true,heard:true},`live input: level ${level}`);
      await session.page.screenshot({path:join(dir,'record-input.png'),scale:'css'});
      await session.page.keyboard.press('Space');
      assert.deepEqual(session.errors,[]);
      report.inputArmed={level:+level.toFixed(3)};
    }
  }
  writeFileSync(join(dir,'smoke.json'),JSON.stringify(report,null,2));
  console.log(report);
} catch (e) {
  await session?.page.screenshot({path:join(dir,'failure.png'),timeout:3000}).catch(()=>{});
  throw e;
} finally {
  await session?.close();
  rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
