import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
for(const consumer of ['app-builder-lib','@electron/asar']) {
 const builderRequire=createRequire(require.resolve('app-builder-lib'));
 const entry=consumer==='app-builder-lib'?require.resolve(consumer):builderRequire.resolve(consumer);
 const r=createRequire(entry), mm=r('minimatch');
 const options=consumer==='app-builder-lib'?{dot:true}:{matchBase:true};
 for(const literal of ['star*.txt','question?.txt','bracket[ab].txt','slash\\name.txt','!private.txt','#notes.txt']) {
  test(`${consumer} escape ${JSON.stringify(literal)}`,(t)=>{
   if (literal.includes('\\') && process.platform === 'win32') return t.skip('Backslash is a host path separator'); // Backslash is a separator on this host, not a literal filename character.
   const pattern=mm.escape(literal,options);
   // Both remaining minimatch consumers inherit host separator semantics.
   const candidate=consumer==='app-builder-lib'&&process.platform==='win32'?literal.replaceAll('\\','/'):literal;
   const match=file=>consumer==='app-builder-lib'?new mm.Minimatch(pattern,options).match(file):mm.minimatch(file,pattern,options);
   assert.equal(match(candidate),true,r.resolve('minimatch'));
   assert.equal(match('unrelated.txt'),false);
  });
 }
}
for (const consumer of ['app-builder-lib', '@electron/universal', 'electron-winstaller']) test(`${consumer} asar create/list/extract with braces and private exclusion`,async()=>{
 const r=createRequire(require.resolve(consumer));
 // Exercise winstaller's CommonJS loading and synchronous extraction contract.
 if (consumer === 'electron-winstaller') assert.equal(typeof require(consumer).createWindowsInstaller, 'function');
 const asar=consumer === 'electron-winstaller'
  ? r('@electron/asar')
  : await import(pathToFileURL(r.resolve('@electron/asar')).href);
 const root=await mkdtemp(path.join(tmpdir(),'runfex-asar-'));
 try {
  const src=path.join(root,'source'),archive=path.join(root,'app.asar');
  await mkdir(path.join(src,'{one,two}'),{recursive:true});
  const metadata={name:'runfex-build-fixture',version:'1.0.0'};
  await writeFile(path.join(src,'package.json'),JSON.stringify(metadata));
  for(const name of ['public','private']) await writeFile(path.join(src,'{one,two}',`${name}.txt`),`${name} bytes`);
  await asar.createPackageWithOptions(src,archive,{globOptions:{ignore:{ignored:entry=>entry.name==='private.txt'}}});
  const entries=asar.listPackage(archive).map(p=>p.replaceAll('\\','/'));
  assert.ok(entries.includes('/{one,two}/public.txt'),JSON.stringify(entries));
  assert.ok(!entries.some(p=>p.endsWith('/private.txt')));
  assert.equal(asar.extractFile(archive,'{one,two}/public.txt').toString(),'public bytes');
  assert.deepEqual(JSON.parse(asar.extractFile(archive,'package.json').toString()),metadata);
  const extracted=path.join(root,'extracted');
  asar.extractAll(archive,extracted);
  assert.equal(await readFile(path.join(extracted,'{one,two}','public.txt'),'utf8'),'public bytes');
  if (consumer === '@electron/universal') {
   const utils = await import(pathToFileURL(path.join(path.dirname(require.resolve(consumer)), 'asar-utils.js')).href);
   assert.deepEqual(utils.generateAsarIntegrity(archive), {algorithm: 'SHA256', hash: createHash('sha256').update(asar.getRawHeader(archive).headerString).digest('hex')});
  }
 } finally {asar.uncacheAll();await rm(root,{recursive:true,force:true});}
});






for (const absolute of [false, true]) test(`ASAR glob ignore array (${absolute ? 'absolute braces root' : 'relative'})`, async () => {
 const builder = createRequire(require.resolve('app-builder-lib'));
 const asar = await import(pathToFileURL(builder.resolve('@electron/asar')).href);
 const root = await mkdtemp(path.join(tmpdir(), 'runfex-ignore-'));
 try {
  const src = path.join(root, absolute ? '{source,other}' : 'source');
  await mkdir(src);
  await writeFile(path.join(src, 'public.txt'), 'public');
  await writeFile(path.join(src, 'private.txt'), 'private');
  const archive = path.join(root, 'app.asar');
  // Relative ignores are evaluated against glob cwd; ASAR does not set it to src.
  // Set cwd explicitly for source-relative exclusion. nobrace preserves a literal
  // braces-containing source root in both the source and absolute ignore glob.
  const ignore = absolute ? `${src.replaceAll('\\', '/')}/**/private.txt` : '**/private.txt';
  await asar.createPackageWithOptions(src, archive, {globOptions: {cwd: src, nobrace: true, ignore: [ignore]}});
  const entries = asar.listPackage(archive).map(p => p.replaceAll('\\', '/'));
  assert.ok(entries.includes('/public.txt'), JSON.stringify(entries));
  assert.ok(!entries.includes('/private.txt'), JSON.stringify(entries));
  assert.equal(asar.extractFile(archive, 'public.txt').toString(), 'public');
 } finally {
  asar.uncacheAll();
  await rm(root, {recursive: true, force: true});
 }
});


