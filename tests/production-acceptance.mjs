// V23 read-only acceptance of the staged public site. No production or remote writes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import lighthouse from 'lighthouse';
import { launch } from 'chrome-launcher';
const require = createRequire(import.meta.url);
const base = 'http://127.0.0.1:4178/';
const out = 'artifacts/production-acceptance';
mkdirSync(out, { recursive: true });
const paths = ['index.html','vision/index.html','library/founders-covenant.html','library/index.html','works/index.html','tree/index.html','living-spectrum.html','atlas.html','explore/index.html','evidence-expedition.html','pages.html'];
const result = {schema:'aift.public-release-acceptance/1', commit:process.env.CANDIDATE_SHA || null, target:'staged site', browser:[], lighthouse:[], failures:[], limitations:['Automated axe scans are not complete WCAG certification','Chromium mobile emulation is not physical Android or iOS','Lighthouse is laboratory data; field INP and Core Web Vitals require production RUM or CrUX','No production deployment or rollback performed']};
const fail = (where,detail) => result.failures.push({where,detail});
const save = () => writeFileSync(out+'/acceptance.json', JSON.stringify(result,null,2)+'\n');
let browser;
try {
  browser = await chromium.launch();
  for (const width of [320,390,768,1440]) {
    const context = await browser.newContext({viewport:{width,height:900},isMobile:width<768,hasTouch:width<768,reducedMotion:'reduce'});
    for (const path of paths) {
      const page = await context.newPage();
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
      // The staged public site must not depend on remote content for its initial rendering.
      await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
      try {
        const response=await page.goto(base+path,{waitUntil:'load',timeout:30000});
        if(response?.status()!==200)fail(path+'@'+width,'HTTP '+response?.status());
        await page.evaluate(()=>document.fonts.ready);
        await page.waitForFunction(()=>document.querySelector('.world-hud'),{},{timeout:10000});
        const metrics=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,main:document.querySelectorAll('main,[role=main]').length,title:document.title,lang:document.documentElement.lang,heading:document.querySelector('h1')?.textContent?.trim()||null}));
        if(metrics.scroll>width+2)fail(path+'@'+width,'horizontal overflow '+metrics.scroll);
        if(!metrics.title||!metrics.lang||!metrics.heading||!metrics.main)fail(path+'@'+width,'missing document title, language, main or H1');
        const menu=page.locator('header.site nav[aria-label="Main"] a, .aift-bar nav[aria-label="Main"] a').filter({hasText:/^Our vision$/});
        if(!path.includes('founders-covenant')&&await menu.count()){
          const destination=await menu.first().evaluate(el=>el.href);
          if(destination!==base+'vision/index.html')fail(path+'@'+width,'Vision menu '+destination);
        }
        await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
        const axe=await page.evaluate(async()=>window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}));
        const violations=axe.violations.map(v=>({id:v.id,impact:v.impact,description:v.description,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}));
        for(const v of violations)fail(path+'@'+width,'axe '+v.id+' ('+v.impact+')');
        if(errors.length)fail(path+'@'+width,errors);
        result.browser.push({path,width,...metrics,errors,violations,axePasses:axe.passes.length,axeIncomplete:axe.incomplete.map(x=>x.id)});
        if(width===390||width===1440)await page.screenshot({path:out+'/'+path.replaceAll('/','-')+'-'+width+'.png'});
      } catch(e){fail(path+'@'+width,String(e));} finally {await page.close();save();}
    }
    await context.close();
  }
} catch(e){fail('browser setup',String(e));} finally {if(browser)await browser.close();save();}
for(const path of ['index.html','vision/index.html']){
  for(const mode of ['mobile','desktop']){
    let chrome;
    try{
      chrome=await launch({chromePath:chromium.executablePath(),chromeFlags:['--headless','--no-sandbox','--disable-dev-shm-usage']});
      const settings={onlyCategories:['performance','accessibility','best-practices','seo'],formFactor:mode};
      if(mode==='desktop'){
        settings.screenEmulation={mobile:false,width:1440,height:900,deviceScaleFactor:1,disabled:false};
        // Lighthouse desktop preset: desktop CPU and network assumptions, rather than
        // the mobile throttling profile combined with desktop scoring.
        settings.throttling={rttMs:40,throughputKbps:10240,cpuSlowdownMultiplier:1,requestLatencyMs:0,downloadThroughputKbps:0,uploadThroughputKbps:0};
      }
      const audit=await lighthouse(base+path,{port:chrome.port,output:'json',logLevel:'error'}, {extends:'lighthouse:default',settings});
      const lhr=audit.lhr;
      const scores=Object.fromEntries(Object.entries(lhr.categories).map(([k,v])=>[k,Math.round(v.score*100)]));
      const lcp=lhr.audits['largest-contentful-paint']?.numericValue??null;
      const cls=lhr.audits['cumulative-layout-shift']?.numericValue??null;
      const tbt=lhr.audits['total-blocking-time']?.numericValue??null;
      // Read-only diagnostics: which element is the LCP, its phase timings and the
      // longest critical request chain, so a moved LCP can be explained from the log.
      const lcpDiagnostics=(()=>{try{
        const tables=[].concat(lhr.audits['largest-contentful-paint-element']?.details?.items??[]);
        const rows=tables.flatMap(t=>t?.items??[]);
        const node=rows.find(r=>r?.node)?.node;
        const phases=rows.filter(r=>r?.phase).map(r=>({phase:r.phase,ms:Math.round(r.timing)}));
        const chain=lhr.audits['critical-request-chains']?.details?.longestChain??null;
        // Lantern's simulated LCP depends on which requests the unthrottled trace saw
        // before the observed LCP, so log those requests (path, start, end, priority).
        const observed=lhr.audits.metrics?.details?.items?.[0]??{};
        const observedLcpMs=Number.isFinite(observed.observedLargestContentfulPaint)?Math.round(observed.observedLargestContentfulPaint):null;
        const requests=(lhr.audits['network-requests']?.details?.items??[])
          .filter(r=>observedLcpMs===null||r.networkRequestTime<=observedLcpMs)
          .sort((a,b)=>(a.networkEndTime??0)-(b.networkEndTime??0)).slice(0,40)
          .map(r=>{let u=String(r.url??'');try{const x=new URL(u);u=x.origin===new URL(base).origin?x.pathname:u;}catch{}
            return {url:u.slice(0,100),startMs:Math.round(r.networkRequestTime??-1),endMs:Math.round(r.networkEndTime??-1),priority:r.priority??null,type:r.resourceType??null,bytes:r.transferSize??null};});
        return {element:node?{selector:node.selector??null,snippet:(node.snippet??'').slice(0,160)}:null,phases,longestChain:chain,observedLcpMs,observedFcpMs:Number.isFinite(observed.observedFirstContentfulPaint)?Math.round(observed.observedFirstContentfulPaint):null,requestsStartedBeforeObservedLcp:requests};
      }catch(e){return {error:String(e)};}})();
      result.lighthouse.push({path,mode,scores,lcpMs:lcp,cls,tbtMs:tbt,lcpDiagnostics});
      for(const [k,min] of Object.entries({performance:90,accessibility:95,'best-practices':95,seo:95}))if(!Number.isFinite(scores[k])||scores[k]<min)fail(path+' '+mode,k+' '+scores[k]+' < '+min);
      if(lcp===null||lcp>2500)fail(path+' '+mode,'LCP '+lcp);
      if(cls===null||cls>0.1)fail(path+' '+mode,'CLS '+cls);
      writeFileSync(out+'/lighthouse-'+path.replaceAll('/','-')+'-'+mode+'.json',JSON.stringify(lhr));
    }catch(e){fail(path+' '+mode,String(e));}finally{if(chrome)await chrome.kill();save();}
  }
}
result.status=result.failures.length?'not-accepted':'automated-gates-passed';
save();
console.log(JSON.stringify({status:result.status,browserRuns:result.browser.length,lighthouseRuns:result.lighthouse.length,lighthouse:result.lighthouse,failures:result.failures},null,2));
if(result.failures.length||result.browser.length!==44||result.lighthouse.length!==4)process.exitCode=1;
