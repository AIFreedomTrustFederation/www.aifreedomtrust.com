import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const site='http://127.0.0.1:4178/';
const shared=['index.html','atlas.html','root-lineage.html'];
const routes=[...shared,'cinematic-world.html','living-universe-explorer.html',
 'constellations.html','pages.html','evidence-expedition.html'];
const browser=await chromium.launch();
const failures=[];

async function checkBoard(page){
 const board=page.locator('.aift-journey-board');
 await board.getByRole('button',{name:/Source Cartography/}).click();
 await board.getByLabel('Find a documented destination').fill('AIFT-Genesis');
 const option=board.locator('.jb-path button').filter({hasText:'AIFT-Genesis'});
 await option.click();
 assert.match(await board.locator('#jb-summary').innerText(),/1 of \d+ visited/);
 await board.locator('.jb-ancestry button').last().click();
 const link=board.getByRole('link',{name:'Inspect documented source'});
 assert.equal(new URL(await link.getAttribute('href')).pathname.toLowerCase(),'/aifreedomtrustfederation/aift-genesis');
 // Verify same-tab navigation and return without depending on GitHub's availability.
 const url=await link.getAttribute('href');
 await page.context().route(url,route=>route.fulfill({contentType:'text/plain',body:'destination'}));
 const original=page.url();
 await link.click();
 await page.waitForURL(url);
 await page.goBack();
 await page.waitForURL(original);
}
try{
 for(const width of [320,360,375,390,412,768,1024,1440]){
  const context=await browser.newContext({viewport:{width,height:850},isMobile:width<768,hasTouch:width<768,reducedMotion:'reduce'});
  for(const path of routes){
   const page=await context.newPage();
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   try{
    const response=await page.goto(site+path);
    assert.equal(response.status(),200);
    await page.evaluate(()=>document.fonts.ready);
    if(shared.includes(path)&&path!=='index.html')await checkBoard(page);
    if(path==='evidence-expedition.html'){
     const file=page.getByLabel('Import a lineage packet (JSON)');
     assert.ok(await file.isVisible(),'native file chooser hidden');
     assert.ok(await file.isEnabled(),'native file chooser disabled');
     await file.focus();
     assert.ok(await file.evaluate(el=>document.activeElement===el),'file chooser not focusable');
     const sizing=await file.evaluate(el=>{
      const rect=el.getBoundingClientRect(), label=el.closest('label').getBoundingClientRect(), style=getComputedStyle(el);
      return {left:rect.left,right:rect.right,labelLeft:label.left,labelRight:label.right,minWidth:style.minWidth,boxSizing:style.boxSizing};
     });
     assert.ok(sizing.left>=sizing.labelLeft-1&&sizing.right<=sizing.labelRight+1&&sizing.right<=width,JSON.stringify(sizing));
     assert.equal(sizing.minWidth,'0px');
     assert.equal(sizing.boxSizing,'border-box');
     const initial=await page.locator('#notice').innerText();
     await file.setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('not JSON')});
     await page.waitForFunction(initial=>document.querySelector('#notice').innerText!==initial,initial);
     assert.ok(await page.locator('#download-packet').isDisabled(),'invalid import enabled export');
     await page.locator('#clear').click();
     assert.equal(await file.inputValue(),'');
     assert.match(await page.locator('#notice').innerText(),/Packet cleared/);
    }
    const metrics=await page.evaluate(width=>({
     actual:document.documentElement.scrollWidth,
     offenders:[...document.body.querySelectorAll('*')].filter(el=>el instanceof HTMLElement&&el.getBoundingClientRect().right>width+2)
      .sort((a,b)=>b.getBoundingClientRect().right-a.getBoundingClientRect().right)
      .slice(0,12).map(el=>[el.tagName,el.id,el.className,Math.round(el.getBoundingClientRect().right)])
    }),width);
    assert.ok(metrics.actual<=width+2,JSON.stringify(metrics));
    assert.deepEqual(errors,[]);
   }catch(error){failures.push(path+' at '+width+'px: '+error.message)}
   await page.close();
  }
  await context.close();
 }
}finally{await browser.close()}
assert.deepEqual(failures,[]);
console.log('Public routes at 320, 360, 375, 390, 412, 768, 1024 and 1440px, native file chooser, and both journey boards passed.');
