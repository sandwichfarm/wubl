import { finalizeEvent, generateSecretKey, nip19 } from 'nostr-tools';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// Only the relay and blob store are fixtures. Exercise Wubl's own address
// resolution and Kehto verification, including the negative case, offline.
export async function signedFixture(page) {
  const html='<!doctype html><title>Wubl test document</title>';
  const hash=createHash('sha256').update(html).digest('hex');
  const event=finalizeEvent({
    kind:35129,created_at:Math.floor(Date.now()/1000),content:'Local test',
    tags:[['d','fixture'],['title','Wubl test'],['x',hash],['server','https://fixture.invalid']],
  },generateSecretKey());
  const address=nip19.naddrEncode({identifier:'fixture',kind:35129,pubkey:event.pubkey,relays:['wss://fixture.invalid']});
  let corrupted=true;
  await page.routeWebSocket(/^wss?:/,ws=>{
    ws.onMessage(raw=>{
      const [type,id]=JSON.parse(raw);
      if(type==='REQ'){
        ws.send(JSON.stringify(['EVENT',id,event]));
        ws.send(JSON.stringify(['EOSE',id]));
      }
    });
  });
  await page.route('https://fixture.invalid/**',r=>r.fulfill({
    status:200,body:corrupted?html+'!':html,headers:{'access-control-allow-origin':'*'},
  }));
  const resolve=a=>page.evaluate(async a=>{
    try {
      const loaded=await window.__wubl.studio.resolveAddress(a);
      return {hash:loaded.hash,html:loaded.html};
    } catch (e) {return {error:String(e)};}
  },a);
  const mismatch=await resolve(address);
  assert.match(mismatch.error??'',/hash|sha-?256|integrity/i);
  corrupted=false;
  assert.deepEqual(await resolve(address),{hash,html});
  await page.unroute('https://fixture.invalid/**');
}
