const {chromium}=require('/opt/shared-browser/node_modules/playwright-core');
const {spawn}=require('node:child_process');const assert=require('node:assert/strict');const path=require('node:path');
const root=path.resolve(__dirname,'..');
(async()=>{const server=spawn('python3',[path.join(__dirname,'preview_server.py')],{stdio:['ignore','pipe','ignore']});let b;
try{
 const port=await new Promise((r,j)=>{server.stdout.once('data',d=>r(String(d).trim()));server.once('error',j)});
 const base='http://127.0.0.1:'+port;
 b=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--disable-background-networking','--disable-extensions','--no-first-run']});
 const page=await b.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
 await page.goto(base+'/app/preview.html',{waitUntil:'domcontentloaded'});await page.locator('#catalog .row').first().waitFor({state:'attached',timeout:20000});
 assert.equal(await page.locator('.composer input:disabled').count(),1);await page.locator('.brand img').evaluate(e=>e.decode());
 assert.equal(await page.locator('.dock>*').count(),5);
 assert.equal(await page.locator('.dock button:disabled').count(),3);
 assert.equal(await page.locator('#catalog .row').count(),20);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 await page.screenshot({path:path.join(root,'preview','FriendX-App-V3-Day1-390.png')});
 await page.locator('#menu').click();
 assert.equal(await page.locator('#drawer').evaluate(e=>e.hidden),false);
 await page.locator('#catalog img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode().catch(()=>{}))));
 await page.screenshot({path:path.join(root,'preview','FriendX-App-V3-Menu-390.png')});
 await page.locator('#close').click();assert(await page.locator('#drawer').evaluate(e=>e.hidden));
 const news=page.locator('.dock a[href="https://news.friendx.top/"]');assert.equal(await news.count(),1);
 await page.goto(base+'/app/',{waitUntil:'domcontentloaded'});
 const session=await page.context().newCDPSession(page);await session.send('Page.enable');
 const manifest=await session.send('Page.getAppManifest');assert(manifest.data);
 const m=JSON.parse(manifest.data);assert.equal(m.display,'standalone');assert.equal(m.scope,'/');assert.equal(m.start_url,'/#day1');
 await page.screenshot({path:path.join(root,'preview','FriendX-App-Install-390.png')});
 await page.locator('.primary').click();await page.waitForURL('https://friendx.top/**',{timeout:20000});
 assert.equal(new URL(page.url()).hostname,'friendx.top');
 console.log(JSON.stringify({preview:true,drawerRows:20,menuOpenClose:true,disabled:3,manifest:m.start_url,actualWebsiteNavigation:page.url(),size:390}));
}finally{if(b)await b.close();server.kill()}
})().catch(e=>{console.error(e.message);process.exitCode=1})
