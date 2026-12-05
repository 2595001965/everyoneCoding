// Windows release staging. Inputs: official Node 24 distribution, installed Pi 1.7.0 and npm ci-ed Atlas.
const fs = require('node:fs');
const p = require('node:path');
const app = p.resolve(__dirname, '..');
const [nodeDir, piDir, atlasDir] = process.argv.slice(2).map(x=>p.resolve(x));
if (!atlasDir || require(p.join(piDir,'package.json')).version !== '1.7.0' || !require('node:child_process').execFileSync(p.join(nodeDir,'node.exe'),['--version'],{encoding:'utf8'}).startsWith('v24.')) throw Error('Expected Node 24, Pi 1.7.0 and Atlas directory');
const dest=p.join(app,'.bundle');
if(fs.existsSync(dest)) throw Error('Use a clean .bundle directory');
const cp=(src,to,filter)=>fs.cpSync(src,to,{recursive:true,dereference:true,filter});
const skip=new Set(['.git','.cache','.vite','.vite-temp','.local','.bin','.env','.workbuddy','test-results']);
const clean=s=>!skip.has(p.basename(s)) && !p.basename(s).startsWith('.env.');
fs.mkdirSync(dest,{recursive:true});
for(const [a,b] of [['node.exe','node.exe'],['LICENSE','NODE-LICENSE']]) cp(p.join(nodeDir,a),p.join(dest,b));
for(const name of ['dist','node_modules','package.json','schemas','docs','examples','README.md','CHANGELOG.md','LICENSE']) if(fs.existsSync(p.join(piDir,name)))cp(p.join(piDir,name),p.join(dest,'pi',name),clean);
const atlas=p.join(dest,'atlas');
for(const name of ['package.json','tsconfig.json','scripts','packages','apps','examples']) cp(p.join(atlasDir,name),p.join(atlas,name),s=>clean(s)&&!['node_modules','dist','test'].includes(p.basename(s)));
const nm=p.join(atlasDir,'node_modules');
for(const name of fs.readdirSync(nm)){
 if(name.startsWith('.') || ['@atlas','electron','playwright','playwright-core','@playwright'].includes(name))continue;
 cp(p.join(nm,name),p.join(atlas,'node_modules',name),clean);
}
for(const dir of ['packages','apps','examples'])for(const name of fs.readdirSync(p.join(atlas,dir))){
 const src=p.join(atlas,dir,name), pkg=require(p.join(src,'package.json'));
 cp(src,p.join(atlas,'node_modules',pkg.name));
}
console.log('Bundled runtime:',dest);
