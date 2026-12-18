const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const path=require('node:path');
const out=mkdtempSync(path.join(tmpdir(),'advos-login-'));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),'src/lib/loginResume.ts','--target','ES2017','--module','commonjs','--skipLibCheck','--outDir',out],{cwd:path.resolve(__dirname,'..')});
const {hasSessionCookie,shouldResumeLogin}=require(path.join(out,'loginResume.js'));
test('persistent session cookies include chunked Supabase tokens but not the code verifier',()=>{
 assert(hasSessionCookie(['sb-ref-auth-token']));
 assert(hasSessionCookie(['sb-ref-auth-token.0','sb-ref-auth-token.1']));
 assert(!hasSessionCookie(['sb-ref-auth-token-code-verifier','other']));
});
test('reopening the root/login page resumes only a server-verified active session',async()=>{
 const names=['sb-ref-auth-token.0'];
 assert.equal(await shouldResumeLogin(false,names,async()=>true),true);
 assert.equal(await shouldResumeLogin(false,names,async()=>false),false);
 assert.equal(await shouldResumeLogin(false,names,async()=>{throw Error('offline')}),false);
});
test('explicit logout and missing cookies never resume a previous session',async()=>{
 let calls=0;const verify=async()=>{calls++;return true;};
 assert.equal(await shouldResumeLogin(true,['sb-ref-auth-token'],verify),false);
 assert.equal(await shouldResumeLogin(false,[],verify),false);
 assert.equal(calls,0);
});
