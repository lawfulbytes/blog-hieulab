import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const postsDir = path.join(root, 'posts');
const dist = path.join(root, 'dist');
const SITE = {
  title: process.env.BLOG_TITLE || 'Blog HieuLab',
  description: process.env.BLOG_DESCRIPTION || 'Ghi chép cá nhân — bài công khai ai cũng đọc được, bài riêng tư chỉ mình tôi.',
  author: process.env.BLOG_AUTHOR || 'Hieu Vu',
  url: (process.env.BLOG_URL || '').replace(/\/$/, ''),
};
const PBKDF2_ITER = 310000;

function esc(s = '') {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function slugify(s) {
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'bai-viet';
}
function parseFrontmatter(raw, file) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file}: thiếu frontmatter --- ... ---`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    if (k === 'tags') v = v.replace(/^\[|\]$/g, '').split(',').map((t) => t.trim()).filter(Boolean);
    else if (k === 'public') v = /^(true|yes|1)$/i.test(v);
    meta[k] = v;
  }
  meta.title ||= path.basename(file, '.md');
  meta.date ||= new Date().toISOString().slice(0, 10);
  meta.tags ||= [];
  meta.public = meta.public === true;
  meta.description ||= '';
  return { meta, body: m[2] };
}

// ---- Markdown tối giản, đủ cho blog ----
function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1" loading="lazy">');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
  return s;
}
function markdown(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = []; const toc = [];
  let i = 0, para = [], list = null, quote = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.type}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.type}>`); list = null; } };
  const flushQuote = () => { if (quote.length) { out.push(`<blockquote>${quote.map((q) => `<p>${inline(q)}</p>`).join('')}</blockquote>`); quote = []; } };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); };
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flushAll(); const lang = line.slice(3).trim(); const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; out.push(`<pre><code class="language-${esc(lang)}">${esc(buf.join('\n'))}</code></pre>`); continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flushAll(); const level = h[1].length; const text = h[2].trim(); const id = slugify(text);
      if (level <= 3) toc.push({ level, text, id });
      out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`); i++; continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flushAll(); out.push('<hr>'); i++; continue; }
    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      flushAll();
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line); i += 2; const rows = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const li = line.match(/^\s*[-*]\s+(.*)$/); const oli = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (li || oli) {
      flushPara(); flushQuote();
      const type = li ? 'ul' : 'ol';
      if (!list || list.type !== type) { flushList(); list = { type, items: [] }; }
      list.items.push((li || oli)[1]); i++; continue;
    }
    if (/^>\s?/.test(line)) { flushPara(); flushList(); quote.push(line.replace(/^>\s?/, '')); i++; continue; }
    if (!line.trim()) { flushAll(); i++; continue; }
    flushList(); flushQuote(); para.push(line.trim()); i++;
  }
  flushAll();
  return { html: out.join('\n'), toc };
}
function plainText(md) {
  return md.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*`_~\[\]()!|-]/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---- Mã hóa bài riêng tư ----
function encryptPost(password, payload) {
  const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, PBKDF2_ITER, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return {
    v: 1, iter: PBKDF2_ITER,
    salt: salt.toString('base64'), iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'),
  };
}
function getPassword() {
  if (process.env.BLOG_PASSWORD) return process.env.BLOG_PASSWORD;
  const f = path.join(root, '.blog-password');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  return '';
}
function decryptSealed(password, sealed) {
  const key = crypto.pbkdf2Sync(password, Buffer.from(sealed.salt, 'base64'), sealed.iter, 32, 'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

// ---- Template ----
function layout({ title, desc = SITE.description, body, depth = 0, extraHead = '' }) {
  const p = '../'.repeat(depth);
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(SITE.title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="stylesheet" href="${p}assets/style.css">
<link rel="alternate" type="application/rss+xml" title="${esc(SITE.title)}" href="${p}rss.xml">
<script>try{var t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>
${extraHead}
</head>
<body>
<header class="site-header">
  <a class="brand" href="${p}index.html">${esc(SITE.title)}</a>
  <nav>
    <a href="${p}index.html">Trang chủ</a>
    <a href="${p}tags.html">Thẻ</a>
    <a href="${p}search.html">Tìm kiếm</a>
    <a href="${p}private.html">🔒 Riêng tư</a>
    <button id="theme-toggle" type="button" aria-label="Đổi giao diện sáng/tối">🌙</button>
  </nav>
</header>
<main class="wrap">
${body}
</main>
<footer class="site-footer">© ${new Date().getFullYear()} ${esc(SITE.author)} · Bài công khai ai cũng đọc được, bài riêng tư đã mã hóa.</footer>
<script src="${p}assets/app.js"></script>
</body>
</html>`;
}
function fmtDate(d) {
  const dt = new Date(d + 'T00:00:00');
  return isNaN(dt) ? d : dt.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function postCard(post, depth = 0) {
  const p = '../'.repeat(depth);
  return `<article class="card">
  <h2><a href="${p}posts/${post.slug}.html">${esc(post.meta.title)}</a></h2>
  <p class="meta">${fmtDate(post.meta.date)}${post.meta.tags.length ? ' · ' + post.meta.tags.map((t) => `<a class="tag" href="${p}tags/${slugify(t)}.html">#${esc(t)}</a>`).join(' ') : ''}</p>
  ${post.meta.description ? `<p>${esc(post.meta.description)}</p>` : `<p>${esc(plainText(post.body).slice(0, 180))}…</p>`}
</article>`;
}

// ---- Build ----
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'posts'), { recursive: true });
fs.mkdirSync(path.join(dist, 'tags'), { recursive: true });
fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'assets'))) {
  fs.copyFileSync(path.join(root, 'assets', f), path.join(dist, 'assets', f));
}
// Ảnh/tệp tĩnh người dùng đặt trong public/ được copy nguyên vẹn
const pub = path.join(root, 'public');
if (fs.existsSync(pub)) fs.cpSync(pub, dist, { recursive: true });

const files = fs.existsSync(postsDir) ? fs.readdirSync(postsDir).filter((f) => f.endsWith('.md')).sort() : [];
const posts = files.map((file) => {
  const raw = fs.readFileSync(path.join(postsDir, file), 'utf8');
  const { meta, body } = parseFrontmatter(raw, file);
  const slug = slugify(meta.slug || file.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, ''));
  const { html, toc } = markdown(body);
  return { file, meta, body, slug, html, toc };
}).sort((a, b) => String(b.meta.date).localeCompare(String(a.meta.date)));

const publicPosts = posts.filter((p) => p.meta.public);
const privatePosts = posts.filter((p) => !p.meta.public);
if (privatePosts.length) {
  console.warn('CẢNH BÁO: bài riêng tư dạng .md trong posts/ sẽ lộ nguyên văn nếu repo công khai. Hãy chuyển sang posts-private/ rồi chạy npm run seal.');
}
// Bài riêng tư đã niêm phong trong posts-sealed/ (chỉ bản mã hóa, commit an toàn kể cả repo công khai)
const sealedDir = path.join(root, 'posts-sealed');
const sealedFiles = fs.existsSync(sealedDir) ? fs.readdirSync(sealedDir).filter((f) => f.endsWith('.json')) : [];
const passwordEarly = getPassword();
if (sealedFiles.length && passwordEarly) {
  for (const f of sealedFiles) {
    try {
      const payload = decryptSealed(passwordEarly, JSON.parse(fs.readFileSync(path.join(sealedDir, f), 'utf8')));
      const { html, toc } = markdown(payload.body || '');
      privatePosts.push({
        file: f, slug: slugify(f.replace(/\.json$/, '')),
        meta: { title: payload.title, date: payload.date, tags: payload.tags || [], public: false, description: '' },
        body: payload.body || '', html, toc,
      });
    } catch {
      console.warn(`CẢNH BÁO: không giải mã được posts-sealed/${f} (sai mật khẩu?). Bỏ qua bài này.`);
    }
  }
} else if (sealedFiles.length) {
  console.warn(`CẢNH BÁO: có ${sealedFiles.length} bài đã niêm phong nhưng chưa đặt mật khẩu BLOG_PASSWORD/.blog-password. Bỏ qua, không xuất nội dung.`);
}
privatePosts.sort((a, b) => String(b.meta.date).localeCompare(String(a.meta.date)));

// Trang chủ
fs.writeFileSync(path.join(dist, 'index.html'), layout({
  title: 'Trang chủ', depth: 0,
  body: `<h1 class="page-title">${esc(SITE.title)}</h1><p class="lead">${esc(SITE.description)}</p>
${publicPosts.length ? publicPosts.map((p) => postCard(p)).join('\n') : '<p>Chưa có bài công khai nào.</p>'}`,
}));

// Bài công khai
for (const post of publicPosts) {
  const tocHtml = post.toc.length > 2
    ? `<aside class="toc"><strong>Mục lục</strong><ul>${post.toc.map((t) => `<li class="lv${t.level}"><a href="#${t.id}">${esc(t.text)}</a></li>`).join('')}</ul></aside>` : '';
  fs.writeFileSync(path.join(dist, 'posts', `${post.slug}.html`), layout({
    title: post.meta.title, desc: post.meta.description || plainText(post.body).slice(0, 160), depth: 1,
    body: `<article class="post"><h1>${esc(post.meta.title)}</h1>
<p class="meta">${fmtDate(post.meta.date)} · ${esc(SITE.author)}${post.meta.tags.length ? ' · ' + post.meta.tags.map((t) => `<a class="tag" href="../tags/${slugify(t)}.html">#${esc(t)}</a>`).join(' ') : ''}</p>
${tocHtml}<div class="content">${post.html}</div></article>`,
  }));
}

// Thẻ
const tagMap = new Map();
for (const p of publicPosts) for (const t of p.meta.tags) {
  if (!tagMap.has(t)) tagMap.set(t, []);
  tagMap.get(t).push(p);
}
fs.writeFileSync(path.join(dist, 'tags.html'), layout({
  title: 'Thẻ', depth: 0,
  body: `<h1 class="page-title">Thẻ</h1><p>${[...tagMap.keys()].sort().map((t) => `<a class="tag big" href="tags/${slugify(t)}.html">#${esc(t)} (${tagMap.get(t).length})</a>`).join(' ') || 'Chưa có thẻ nào.'}</p>`,
}));
for (const [tag, list] of tagMap) {
  fs.writeFileSync(path.join(dist, 'tags', `${slugify(tag)}.html`), layout({
    title: `#${tag}`, depth: 1,
    body: `<h1 class="page-title">#${esc(tag)}</h1>${list.map((p) => postCard(p, 1)).join('\n')}`,
  }));
}

// Tìm kiếm (chỉ bài công khai)
fs.writeFileSync(path.join(dist, 'search-index.json'), JSON.stringify(publicPosts.map((p) => ({
  title: p.meta.title, url: `posts/${p.slug}.html`, date: p.meta.date, tags: p.meta.tags,
  text: plainText(p.body).slice(0, 4000),
}))));
fs.writeFileSync(path.join(dist, 'search.html'), layout({
  title: 'Tìm kiếm', depth: 0,
  body: `<h1 class="page-title">Tìm kiếm</h1>
<input id="search-box" type="search" placeholder="Gõ từ khoá (không dấu cũng được)…" autocomplete="off">
<div id="search-results"></div>
<script src="assets/search.js"></script>`,
}));

// RSS bài công khai
const rssItems = publicPosts.map((p) => `  <item>
    <title>${esc(p.meta.title)}</title>
    <link>${SITE.url}/posts/${p.slug}.html</link>
    <guid>${SITE.url}/posts/${p.slug}.html</guid>
    <pubDate>${new Date(p.meta.date + 'T00:00:00').toUTCString()}</pubDate>
    <description>${esc(p.meta.description || plainText(p.body).slice(0, 300))}</description>
  </item>`).join('\n');
fs.writeFileSync(path.join(dist, 'rss.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>${esc(SITE.title)}</title>
  <link>${SITE.url}/</link>
  <description>${esc(SITE.description)}</description>
  <language>vi</language>
${rssItems}
</channel></rss>`);

// Bài riêng tư: mã hóa, không lộ tiêu đề/nội dung
const password = getPassword();
let blobs = [];
if (privatePosts.length && password) {
  blobs = privatePosts.map((p) => encryptPost(password, {
    title: p.meta.title, date: p.meta.date, tags: p.meta.tags, html: p.html,
  }));
  console.log(`Đã mã hóa ${blobs.length} bài riêng tư (AES-256-GCM, PBKDF2 ${PBKDF2_ITER} vòng).`);
} else if (privatePosts.length) {
  console.warn(`CẢNH BÁO: có ${privatePosts.length} bài riêng tư nhưng chưa đặt mật khẩu (biến BLOG_PASSWORD hoặc file .blog-password). Bỏ qua bài riêng tư, không xuất nội dung.`);
}
fs.writeFileSync(path.join(dist, 'private.html'), layout({
  title: 'Bài riêng tư', desc: 'Khu vực riêng tư, cần mật khẩu.', depth: 0,
  body: `<h1 class="page-title">🔒 Bài riêng tư</h1>
<p class="lead">Nội dung đã mã hóa. Nhập mật khẩu blog để mở khóa ngay trên trình duyệt của bạn.</p>
<form id="unlock-form" class="unlock">
  <input id="unlock-password" type="password" placeholder="Mật khẩu blog" autocomplete="current-password" required>
  <button type="submit">Mở khóa</button>
</form>
<p id="unlock-error" class="error" hidden>Sai mật khẩu, thử lại nhé.</p>
<div id="private-area"></div>
<script>window.__PRIVATE_BLOBS__=${JSON.stringify(blobs)};</script>
<script src="assets/private.js"></script>`,
}));

fs.writeFileSync(path.join(dist, '404.html'), layout({
  title: 'Không tìm thấy trang', depth: 0,
  body: '<h1 class="page-title">404</h1><p>Trang này không tồn tại. <a href="index.html">Về trang chủ</a></p>',
}));
fs.writeFileSync(path.join(dist, '.nojekyll'), '');
console.log(`Build xong: ${publicPosts.length} bài công khai, ${blobs.length} bài riêng tư đã mã hóa → dist/`);
