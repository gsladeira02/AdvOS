const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync,readFileSync}=require('node:fs');
const {tmpdir}=require('node:os');
const path=require('node:path');
const out=mkdtempSync(path.join(tmpdir(),'advos-dock-'));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),'src/lib/dockPreferences.ts','--target','ES2017','--module','commonjs','--skipLibCheck','--outDir',out],{cwd:path.resolve(__dirname,'..')});
const {normalizeDock,defaultDock,dockStorageKey,DOCK_APP_IDS,ADMIN_DOCK_APPS}=require(path.join(out,'dockPreferences.js'));
test('Dock preserves exact ordering and removed favorites, including an empty Dock',()=>{
 assert.deepEqual(normalizeDock(['whatsapp','clientes','dashboard','clientes','unknown'],true),['whatsapp','clientes','dashboard']);
 assert.deepEqual(normalizeDock([],false),[]);
 assert.equal(normalizeDock(null,true),null);
 assert.equal(normalizeDock([1],true),null);
 assert.equal(normalizeDock(Array(23).fill('clientes'),true),null);
});
test('Member favorites never include administrative modules and storage keys are per profile',()=>{
 assert.deepEqual(normalizeDock(['asaas','clientes','usuarios','whatsapp'],false),['clientes','whatsapp']);
 assert(defaultDock(false).every(id=>!ADMIN_DOCK_APPS.includes(id)));
 assert.notEqual(dockStorageKey('profile-A'),dockStorageKey('profile-B'));
 assert.equal(DOCK_APP_IDS.length,22);
});
test('Dock endpoint verifies signed-in profile and never accepts a browser profile as database scope',()=>{
 const src=readFileSync('src/app/api/desktop/dock/route.ts','utf8');
 assert.match(src,/getCurrentProfile\(\)/);
 assert.match(src,/body\?\.profileId!==String\(profile.id\)/);
 assert.match(src,/profile_id:profile.id/);
 assert.match(src,/\.eq\('profile_id',profile.id\)/);
 assert.match(src,/ignoreDuplicates:body.initialize===true/);
 assert.match(src,/private, no-store/);
});
