// Niêm phong bài riêng tư: posts-private/*.md (không commit) -> posts-sealed/*.json (đã mã hóa, commit được)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'posts-private');
const outDir = path.join(root, 'posts-sealed');
const ITER = 310000;

function getPassword() {
  if (process.env.BLOG_PASSWORD) return process.env.BLOG_PASSWORD;
  const f = path.join(root, '.blog-password');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '';
}
const password = getPassword();
if (!password) { console.error('Chưa có mật khẩu: đặt BLOG_PASSWORD hoặc tạo file .blog-password'); process.exit(1); }
if (!fs.existsSync(srcDir)) { console.log('Chưa có thư mục posts-private/'); process.exit(0); }
fs.mkdirSync(outDir, { recursive: true });

for (const file of fs.readdirSync(srcDir).filter((f) => f.endsWith('.md'))) {
  const raw = fs.readFileSync(path.join(srcDir, file), 'utf8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) { console.warn(`Bỏ qua ${file}: thiếu frontmatter`); continue; }
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':'); if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    if (k === 'tags') v = v.replace(/^\[|\]$/g, '').split(',').map((t) => t.trim()).filter(Boolean);
    meta[k] = v;
  }
  const payload = { title: meta.title || file, date: meta.date || '', tags: meta.tags || [], body: m[2] };
  const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, ITER, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const sealed = { v: 1, iter: ITER, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  const out = path.join(outDir, file.replace(/\.md$/, '.json'));
  fs.writeFileSync(out, JSON.stringify(sealed));
  console.log(`Đã niêm phong ${file} -> posts-sealed/${path.basename(out)}`);
}
