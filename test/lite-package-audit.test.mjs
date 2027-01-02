import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillService } from '../dist/skills.js';
const require = createRequire(import.meta.url);
const cfg = require('../electron-builder.lite.cjs');
test('lite installer excludes private runtime, caches, database and staged binary',()=>{
  assert(cfg.files.includes('workers/**/*'));
  assert(cfg.files.includes('runtime/cloudflared.exe'));
  assert(cfg.files.includes('runtime/python-embed/**/*'));
  assert(!cfg.files.includes('runtime/**/*'));
  assert(!cfg.files.some(x=>/runtime\/(memory|.*venv|test-artifacts)/.test(x)));
  assert.equal(cfg.directories.output,'release-lite');
});
// A computer set up from the Lite installer lacked one skill, and skills_registry list/search then failed for all 54.
test('lite installer leaves out no skill',()=>{
  assert.deepEqual(cfg.files.filter(x=>x.startsWith('!skills/')),[]);
});
test('a skill missing from this computer does not hide the others',()=>{
  const dir = mkdtempSync(join(tmpdir(),'nhd-skills-'));
  try {
    mkdirSync(join(dir,'docx-generator'));
    cpSync('skills/van-ban-theo-mau',join(dir,'van-ban-theo-mau'),{recursive:true});
    cpSync('skills/viet-admin-format-checker',join(dir,'viet-admin-format-checker'),{recursive:true});
    const skills = new SkillService({disabledSkills:[]});
    skills.root = dir;
    assert.deepEqual(skills.list().map(x=>x.id).sort(),['van-ban-theo-mau','viet-admin-format-checker']);
    assert.deepEqual(skills.search('dung_tu_mau.py').map(x=>x.id),['van-ban-theo-mau']);
    const check = skills.validate();
    assert.equal(check.valid,2);
    assert.match(check.skills.find(x=>x.id==='docx-generator').error,/missing/);
    assert.throws(()=>skills.get('docx-generator'),/missing/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('skill instructions name no install folder of one computer',()=>{
  const wrong = readdirSync('skills',{recursive:true}).map(String).filter(x=>/SKILL\.md$/.test(x))
    .filter(x=>/ChatGPT[- ]Workstation[- ]MCP\\(?:resources|skills)/i.test(readFileSync(join('skills',x),'utf8')));
  assert.deepEqual(wrong,[]);
});
