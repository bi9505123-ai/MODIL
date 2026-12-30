import 'dotenv/config';
import { execFile } from 'child_process';
import { promisify } from 'util';
const ef = promisify(execFile);
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const cookie = process.env.TEMP + '\\moodle_cookies.txt';
const base='https://moodle.alaqsa.edu.ps';
async function curl(args){ const {stdout}=await ef('curl.exe',['-s','-L','--max-time','45','-A',UA,'-b',cookie,'-c',cookie,...args],{maxBuffer:20*1024*1024}); return stdout; }
const my = await curl([base+'/my/']);
const sk = my.match(/"sesskey":"([^"]+)"/)[1];
const url = `${base}/lib/ajax/service.php?sesskey=${sk}&info=core_course_get_contents`;
const payload = JSON.stringify([{index:0,methodname:'core_course_get_contents',args:{courseid:4737}}]);
const raw = await curl(['-H','Content-Type: application/json','--data',payload,url]);
let d; try { d=JSON.parse(raw); } catch { console.log('NONJSON', raw.slice(0,300)); process.exit(1); }
const first=d[0];
console.log('error', first.error, first.exception?.message||'');
const sections = first.data || [];
console.log('sections', sections.length);
for(const s of sections.slice(0,10)){
  console.log('SEC', s.name, 'mods', (s.modules||[]).length);
  for(const m of (s.modules||[])){
    if(['resource','folder','url','page','book'].includes(m.modname)){
      console.log('  MOD', m.modname, m.name, 'contents', (m.contents||[]).map(c=>({filename:c.filename,fileurl:(c.fileurl||'').slice(0,120),token:!!c.token})));
    }
  }
}
