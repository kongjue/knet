// Local unsigned build only. Run from any directory with Node 22+, Go, Corepack and xz.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { injectConsoleMeta, verifyRootAssetPaths } from '../src/console/scripts/pack.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const json = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
const v = json('versions.json');
const manifest = json('src/console/package/manifest.json');
const target = process.argv[2] ?? 'all';
if (!['base','console','all','check'].includes(target)) throw Error('Use base, console, all or check');
for (const key of ['product','base','console','host']) {
  if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}(-[a-zA-Z0-9.-]{1,32})?$/.test(v[key])) throw Error('Invalid ' + key);
}
if (v.console !== manifest.version || v.console !== json('src/console/package.json').version)
  throw Error('Console package and manifest must match versions.json');
for (const component of ['base','console']) {
  if ((target === component || target === 'all') && v[component] !== v.product)
    throw Error(component + ' must match the release tag. Build only the changed component.');
}
if (target === 'check') process.exit(0);
const stamp = new Date().toISOString().replace(/\D/g,'').slice(0,12);
const dir = join(root,'dist-sr1010');
mkdirSync(dir,{recursive:true});
const out = mkdtempSync(join(dir, v.product+'-'));
const run = (cwd, cmd, args, env={}) => execFileSync(cmd,args,{
  cwd:join(root,cwd),stdio:'inherit',env:{...process.env,GOPROXY:'off',COREPACK_ENABLE_NETWORK:'0',...env}
});
if (target !== 'console') {
  const pub = readFileSync(join(root,'release.pub'),'utf8').trim();
  if (Buffer.from(pub,'base64').length !== 32 || !/^[A-Za-z0-9+/]{43}=$/.test(pub)) throw Error('Invalid release.pub');
  const flags = '-s -w -X main.buildVersion='+v.host+' -X zteplus/internal/model.ProductStamp=KNET-BUILD:'+v.base+'+'+stamp+'@'+v.host+'; -X zteplus/internal/app.HomelabReleasePublicKey='+pub;
  const bin = join(out,'zteplus');
  run('src/zteplus','go',['build','-trimpath','-ldflags',flags,'-o',bin,'.'],{GOOS:'linux',GOARCH:'arm64',CGO_ENABLED:'0'});
  if (!readFileSync(bin).includes('KNET-BUILD:'+v.base+'+'+stamp+'@'+v.host+';')) throw Error('Missing product stamp');
  run('.','xz',['-9e','--check=crc32','-k',bin]);
  run('.','xz',['-t',bin+'.xz']);
}
if (target !== 'base') {
  run('src/console','corepack',['pnpm','run','build']);
  run('src/console','node',['scripts/check-package.mjs','--stage-only','--skip-build']);
  const html = readFileSync(join(root,'src/console/dist/index.html'),'utf8');
  verifyRootAssetPaths(injectConsoleMeta(html,manifest));
  run('.','tar',['-czf',join(out,'console-stage.tar.gz'),'-C','src/console/release/stage','.']);
}
const commit = execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const dirty = !!execFileSync('git',['status','--porcelain'],{cwd:root}).length;
writeFileSync(join(out,'build.json'),JSON.stringify({versions:v,target,commit,dirty,stamp,signed:false},null,2)+'\n');
run('.','git',['archive','--format=tar.gz','-o',join(out,'source-HEAD.tar.gz'),'HEAD']);
if (dirty) console.warn('Uncommitted changes excluded from source-HEAD. Rebuild from a clean commit before distribution.');
const files = ['build.json','source-HEAD.tar.gz'];
if (target !== 'base') files.push('console-stage.tar.gz');
if (target !== 'console') files.push('zteplus.xz');
writeFileSync(join(out,'checksums'),files.map(f=>createHash('sha256').update(readFileSync(join(out,f))).digest('hex')+'  '+f+'\n').join(''));
console.log('Unsigned candidate:',out);
