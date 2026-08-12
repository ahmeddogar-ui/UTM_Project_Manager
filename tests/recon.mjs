import { chromium } from '@playwright/test';
import fs from 'node:fs';
const b=await chromium.launch();
const ctx=await b.newContext({storageState:JSON.parse(fs.readFileSync('tests/.auth/associate.json','utf8'))});
const p=await ctx.newPage();
let popup=null; p.on('popup',pg=>{popup=pg;});
await p.goto('http://localhost:3000/big-events/QA_BE_EDIT_20260720',{waitUntil:'domcontentloaded'});
await p.waitForTimeout(6000);
const btn=p.locator('button', {hasText:'Link from Drive'}).first();
await btn.waitFor({state:'visible', timeout:15000});
console.log('1. before click, disabled:', await btn.isDisabled());
await btn.click();
await p.waitForTimeout(1800);
console.log('2. after click, disabled (spinner):', await btn.isDisabled());
if(popup){ await popup.waitForLoadState().catch(()=>{}); await popup.close(); console.log('3. closed auth popup to CANCEL'); }
else console.log('3. no popup captured');
await p.waitForTimeout(4000);
console.log('4. after cancel, disabled:', await btn.isDisabled(), '  <-- FALSE = reverted to normal ✓');
await b.close();
