(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const LS_TOKEN = 'blogAdminToken';
  const LS_CFG = 'blogAdminCfg';
  const LS_DRAFT = 'blogAdminDraft';
  const PBKDF2_ITER = 310000; // khớp src/seal.mjs

  // editing: { path, sha, visibility } khi sửa bài đã đăng; null khi bài mới
  let editing = null;

  const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function slugify(s) {
    return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'bai-viet';
  }
  function b64encodeBytes(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    return btoa(bin);
  }
  const b64encodeText = (text) => b64encodeBytes(new TextEncoder().encode(text));
  const b64decodeText = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
  const b64decodeBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  // ---------- Markdown xem trước (cùng luật với src/build.mjs) ----------
  function inline(s) {
    const codes = [];
    s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
    s = esc(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => `<img src="${src.replace(/^\.\.\//, '')}" alt="${alt}" loading="lazy">`);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
    return s;
  }
  function markdown(md) {
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0, para = [], list = null, quote = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
    const flushList = () => { if (list) { out.push(`<${list.type}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.type}>`); list = null; } };
    const flushQuote = () => { if (quote.length) { out.push(`<blockquote>${quote.map((q) => `<p>${inline(q)}</p>`).join('')}</blockquote>`); quote = []; } };
    const flushAll = () => { flushPara(); flushList(); flushQuote(); };
    while (i < lines.length) {
      const line = lines[i];
      if (/^```/.test(line)) {
        flushAll(); const buf = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++; out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue;
      }
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) { flushAll(); out.push(`<h${h[1].length}>${inline(h[2].trim())}</h${h[1].length}>`); i++; continue; }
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
    return out.join('\n');
  }

  // ---------- Mã hóa bài riêng tư: khớp định dạng src/seal.mjs ----------
  async function sealPost(password, payload) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' },
      baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const joined = new Uint8Array(await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(payload))));
    const data = joined.subarray(0, joined.length - 16);
    const tag = joined.subarray(joined.length - 16);
    return {
      v: 1, iter: PBKDF2_ITER,
      salt: b64encodeBytes(salt), iv: b64encodeBytes(iv),
      tag: b64encodeBytes(tag), data: b64encodeBytes(data),
    };
  }
  async function unsealPost(password, sealed) {
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64decodeBytes(sealed.salt), iterations: sealed.iter, hash: 'SHA-256' },
      baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const data = b64decodeBytes(sealed.data); const tag = b64decodeBytes(sealed.tag);
    const joined = new Uint8Array(data.length + tag.length);
    joined.set(data); joined.set(tag, data.length);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decodeBytes(sealed.iv) }, key, joined);
    return JSON.parse(new TextDecoder().decode(plain));
  }

  // ---------- GitHub API ----------
  const cfg = () => ({
    owner: $('cfg-owner').value.trim(),
    repo: $('cfg-repo').value.trim(),
    token: $('cfg-token').value.trim(),
  });
  async function gh(path, opts = {}) {
    const { token } = cfg();
    const res = await fetch(`https://api.github.com${path}`, {
      ...opts,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    if (res.status === 404 && opts.allow404) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const hint = res.status === 401 ? 'Token không đúng hoặc đã hết hạn.'
        : res.status === 403 ? 'Token thiếu quyền Contents (Read and write) cho repo này, hoặc bị giới hạn tốc độ.'
        : res.status === 404 ? 'Không thấy repo/thư mục — kiểm tra tên tài khoản, tên repo và token có chọn đúng repo không.'
        : res.status === 409 || res.status === 422 ? 'File đã thay đổi trên GitHub — tải lại danh sách rồi thử lại.'
        : '';
      throw new Error(`GitHub trả lỗi ${res.status}${data.message ? `: ${data.message}` : ''}. ${hint}`);
    }
    return data;
  }
  const repoPath = () => `/repos/${encodeURIComponent(cfg().owner)}/${encodeURIComponent(cfg().repo)}`;
  const contentsPath = (p) => `${repoPath()}/contents/${p.split('/').map(encodeURIComponent).join('/')}`;

  async function putFile(path, contentB64, message, sha) {
    return gh(contentsPath(path), {
      method: 'PUT',
      body: JSON.stringify({ message, content: contentB64, branch: 'main', ...(sha ? { sha } : {}) }),
    });
  }
  async function getFile(path) {
    const f = await gh(contentsPath(path), { allow404: true });
    return f && f.type === 'file' ? f : null;
  }

  // ---------- Trạng thái / thông báo ----------
  function setStatus(el, html, kind = '') {
    el.hidden = false;
    el.className = `status ${kind}`;
    el.innerHTML = html;
  }
  const visibility = () => document.querySelector('input[name="visibility"]:checked').value;

  function syncVisibility() {
    $('blog-password-wrap').hidden = visibility() !== 'private';
    saveDraft();
  }

  // ---------- Nháp tự lưu ----------
  function collectDraft() {
    return {
      title: $('f-title').value, date: $('f-date').value, tags: $('f-tags').value,
      desc: $('f-desc').value, body: $('f-body').value, visibility: visibility(),
      editing,
    };
  }
  function saveDraft() {
    try {
      localStorage.setItem(LS_DRAFT, JSON.stringify(collectDraft()));
      $('draft-note').textContent = `Nháp tự lưu trong trình duyệt này · ${new Date().toLocaleTimeString('vi-VN')}`;
    } catch (e) { /* bỏ qua */ }
  }
  function restoreDraft() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(LS_DRAFT) || 'null'); } catch (e) { /* bỏ qua */ }
    if (!d) return;
    $('f-title').value = d.title || '';
    $('f-date').value = d.date || '';
    $('f-tags').value = d.tags || '';
    $('f-desc').value = d.desc || '';
    $('f-body').value = d.body || '';
    if (d.visibility) document.querySelector(`input[name="visibility"][value="${d.visibility}"]`).checked = true;
    editing = d.editing || null;
    showEditing();
  }
  function showEditing() {
    const note = $('editing-note');
    if (editing) {
      setStatus(note, `Đang sửa bài đã đăng: <code>${esc(editing.path)}</code> (${editing.visibility === 'private' ? '🔒 riêng tư' : '🌐 công khai'}). Bấm Đăng bài để cập nhật, hoặc Bài mới để bỏ.`);
      $('btn-publish').textContent = '🚀 Cập nhật bài';
    } else {
      note.hidden = true;
      $('btn-publish').textContent = '🚀 Đăng bài';
    }
  }

  function renderPreview() {
    const title = $('f-title').value.trim();
    const body = $('f-body').value;
    $('preview').innerHTML = (title ? `<h1>${esc(title)}</h1>` : '')
      + (body.trim() ? markdown(body) : '<p class="meta">Nội dung xem trước sẽ hiện ở đây.</p>');
  }
  const onEdit = () => { renderPreview(); saveDraft(); };

  // ---------- Kết nối ----------
  async function connect(save) {
    const { owner, repo, token } = cfg();
    const st = $('connect-status');
    if (!owner || !repo || !token) { setStatus(st, 'Điền đủ tài khoản, tên repo và token nhé.', 'err'); return false; }
    setStatus(st, 'Đang kiểm tra kết nối với GitHub…');
    try {
      const [user, repository] = await Promise.all([gh('/user'), gh(repoPath())]);
      if (save) {
        localStorage.setItem(LS_TOKEN, token);
        localStorage.setItem(LS_CFG, JSON.stringify({ owner, repo }));
      }
      $('btn-logout').hidden = false;
      setStatus(st, `✅ Đã kết nối: tài khoản <strong>${esc(user.login)}</strong>, repo <strong>${esc(repository.full_name)}</strong>. Token đã lưu trong trình duyệt này.`, 'ok');
      return true;
    } catch (err) {
      setStatus(st, `❌ ${esc(err.message)}`, 'err');
      return false;
    }
  }

  // ---------- Danh sách bài ----------
  function parseFrontmatter(raw) {
    const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!m) return { meta: {}, body: raw };
    const meta = {};
    for (const line of m[1].split(/\r?\n/)) {
      const i = line.indexOf(':'); if (i < 0) continue;
      const k = line.slice(0, i).trim();
      let v = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
      if (k === 'tags') v = v.replace(/^\[|\]$/g, '').split(',').map((t) => t.trim()).filter(Boolean);
      meta[k] = v;
    }
    return { meta, body: m[2] };
  }

  async function listPosts() {
    const box = $('post-list');
    if (!cfg().token) { box.innerHTML = '<p class="meta">Kết nối GitHub ở bước 1 trước đã.</p>'; return; }
    box.innerHTML = '<p class="meta">Đang tải từ GitHub…</p>';
    try {
      const [pub, sealed] = await Promise.all([
        gh(contentsPath('posts'), { allow404: true }),
        gh(contentsPath('posts-sealed'), { allow404: true }),
      ]);
      const rows = [];
      for (const f of (Array.isArray(pub) ? pub : []).filter((x) => x.name.endsWith('.md'))) {
        let title = f.name, date = '';
        try {
          const file = await getFile(f.path);
          const { meta } = parseFrontmatter(b64decodeText(file.content));
          title = meta.title || f.name; date = meta.date || '';
        } catch (e) { /* giữ tên file */ }
        rows.push({ path: f.path, sha: f.sha, title, date, visibility: 'public' });
      }
      for (const f of (Array.isArray(sealed) ? sealed : []).filter((x) => x.name.endsWith('.json'))) {
        rows.push({ path: f.path, sha: f.sha, title: f.name.replace(/\.json$/, ''), date: (f.name.match(/^\d{4}-\d{2}-\d{2}/) || [''])[0], visibility: 'private' });
      }
      rows.sort((a, b) => String(b.date || b.path).localeCompare(String(a.date || a.path)));
      if (!rows.length) { box.innerHTML = '<p class="meta">Chưa có bài nào trên GitHub.</p>'; return; }
      box.innerHTML = rows.map((r, i) => `
        <div class="post-row">
          <div>
            <span class="badge">${r.visibility === 'private' ? '🔒 Riêng tư (đã niêm phong)' : '🌐 Công khai'}</span>
            <span class="t">${esc(r.title)}</span>
            <div class="meta">${esc(r.date)} · <code>${esc(r.path)}</code></div>
          </div>
          <div class="row-actions">
            <button type="button" data-act="edit" data-i="${i}">${r.visibility === 'private' ? 'Mở để sửa' : 'Sửa'}</button>
            <button type="button" class="danger" data-act="delete" data-i="${i}">Xoá</button>
          </div>
        </div>`).join('');
      box.querySelectorAll('button[data-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const r = rows[+btn.dataset.i];
          if (btn.dataset.act === 'edit') editPost(r);
          else deletePost(r);
        });
      });
    } catch (err) {
      box.innerHTML = `<p class="error">❌ ${esc(err.message)}</p>`;
    }
  }

  async function editPost(row) {
    const st = $('publish-status');
    try {
      const file = await getFile(row.path);
      if (!file) throw new Error('Không đọc được file bài trên GitHub.');
      if (row.visibility === 'public') {
        const { meta, body } = parseFrontmatter(b64decodeText(file.content));
        $('f-title').value = meta.title || '';
        $('f-date').value = meta.date || '';
        $('f-tags').value = (meta.tags || []).join(', ');
        $('f-desc').value = meta.description || '';
        $('f-body').value = body.replace(/^\n+/, '');
        document.querySelector('input[name="visibility"][value="public"]').checked = true;
      } else {
        const password = $('f-blog-password').value;
        if (!password) {
          document.querySelector('input[name="visibility"][value="private"]').checked = true;
          syncVisibility();
          setStatus(st, 'Nhập <strong>mật khẩu blog</strong> ở mục bài riêng tư phía trên, rồi bấm “Mở để sửa” lại để giải mã bài.', 'err');
          $('f-blog-password').focus();
          return;
        }
        let payload;
        try { payload = await unsealPost(password, JSON.parse(b64decodeText(file.content))); }
        catch (e) { setStatus(st, '❌ Sai mật khẩu blog, không mở được bài riêng tư này.', 'err'); return; }
        $('f-title').value = payload.title || '';
        $('f-date').value = payload.date || '';
        $('f-tags').value = (payload.tags || []).join(', ');
        $('f-desc').value = '';
        $('f-body').value = (payload.body || '').replace(/^\n+/, '');
        document.querySelector('input[name="visibility"][value="private"]').checked = true;
      }
      editing = { path: row.path, sha: file.sha, visibility: row.visibility };
      syncVisibility(); showEditing(); onEdit();
      setStatus(st, `Đã nạp bài “${esc($('f-title').value)}” vào khung soạn. Sửa xong bấm Cập nhật bài.`, 'ok');
      $('editor-card').scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      setStatus(st, `❌ ${esc(err.message)}`, 'err');
    }
  }

  async function deletePost(row) {
    if (!confirm(`Xoá hẳn bài này khỏi GitHub?\n\n${row.title}\n${row.path}\n\nBlog sẽ mất bài sau khoảng 1 phút.`)) return;
    const st = $('publish-status');
    try {
      await gh(contentsPath(row.path), {
        method: 'DELETE',
        body: JSON.stringify({ message: `Xoa bai ${row.path}`, sha: row.sha, branch: 'main' }),
      });
      if (editing && editing.path === row.path) { editing = null; showEditing(); saveDraft(); }
      setStatus(st, `🗑️ Đã xoá <code>${esc(row.path)}</code>. Chờ khoảng 1 phút blog cập nhật.`, 'ok');
      listPosts();
    } catch (err) {
      setStatus(st, `❌ ${esc(err.message)}`, 'err');
    }
  }

  // ---------- Đăng bài ----------
  async function publish() {
    const st = $('publish-status');
    const title = $('f-title').value.trim();
    const date = $('f-date').value || new Date().toISOString().slice(0, 10);
    const tags = $('f-tags').value.split(',').map((t) => t.trim()).filter(Boolean);
    const desc = $('f-desc').value.trim();
    const body = $('f-body').value;
    const vis = visibility();
    if (!cfg().token) { setStatus(st, 'Kết nối GitHub ở bước 1 trước đã.', 'err'); $('connect-card').scrollIntoView({ behavior: 'smooth' }); return; }
    if (!title) { setStatus(st, 'Điền tiêu đề bài đã nhé.', 'err'); $('f-title').focus(); return; }
    if (!body.trim()) { setStatus(st, 'Nội dung bài đang trống.', 'err'); $('f-body').focus(); return; }
    if (editing && editing.visibility !== vis) {
      setStatus(st, 'Bài đang sửa không đổi được công khai ↔ riêng tư tại đây. Hãy xoá bài cũ ở danh sách rồi đăng bài mới với lựa chọn còn lại.', 'err');
      return;
    }

    const btn = $('btn-publish');
    btn.disabled = true;
    try {
      let path; let contentB64; let message;
      if (vis === 'public') {
        path = editing ? editing.path : `posts/${date}-${slugify(title)}.md`;
        const md = `---\ntitle: ${title}\ndate: ${date}\ntags: [${tags.join(', ')}]\npublic: true\n${desc ? `description: ${desc}\n` : ''}---\n\n${body.trim()}\n`;
        contentB64 = b64encodeText(md);
        message = editing ? `Sua bai: ${title}` : `Bai moi: ${title}`;
      } else {
        const password = $('f-blog-password').value;
        if (!password) { setStatus(st, 'Nhập mật khẩu blog để mã hóa bài riêng tư.', 'err'); $('f-blog-password').focus(); return; }
        path = editing ? editing.path : `posts-sealed/${date}-${slugify(title)}.json`;
        setStatus(st, '🔒 Đang mã hóa bài ngay trên máy này…');
        const sealed = await sealPost(password, { title, date, tags, body: `\n${body.trim()}\n` });
        contentB64 = b64encodeText(JSON.stringify(sealed));
        message = editing ? 'Sua bai rieng tu (da ma hoa)' : 'Bai rieng tu moi (da ma hoa)';
      }

      let sha = editing ? editing.sha : null;
      if (!editing) {
        const existing = await getFile(path);
        if (existing) {
          if (!confirm(`Đã có bài trùng tên file:\n${path}\n\nGhi đè bài cũ?`)) { setStatus(st, 'Đã huỷ, chưa đăng gì cả.'); return; }
          sha = existing.sha;
        }
      }
      setStatus(st, 'Đang đẩy bài lên GitHub…');
      const result = await putFile(path, contentB64, message, sha);
      editing = { path, sha: result.content.sha, visibility: vis };
      showEditing(); saveDraft();
      const blogUrl = new URL('index.html', location.href).href;
      const readUrl = vis === 'private' ? new URL('private.html', location.href).href : blogUrl;
      setStatus(st, `🎉 Đã đăng ${vis === 'private' ? 'bài riêng tư (chỉ bản mã hóa lên GitHub)' : 'bài công khai'}: <code>${esc(path)}</code>.<br>Chờ khoảng <strong>1 phút</strong> để GitHub dựng lại blog, rồi mở <a href="${readUrl}" target="_blank" rel="noopener">${vis === 'private' ? 'khu riêng tư' : 'trang blog'}</a> để xem.`, 'ok');
      listPosts();
    } catch (err) {
      setStatus(st, `❌ ${esc(err.message)}`, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Chèn ảnh ----------
  async function uploadImage(file) {
    const st = $('publish-status');
    if (!cfg().token) { setStatus(st, 'Kết nối GitHub ở bước 1 trước khi chèn ảnh.', 'err'); return; }
    const ext = (file.name.match(/\.[a-z0-9]+$/i) || ['.jpg'])[0].toLowerCase();
    const base = slugify(file.name.replace(/\.[^.]+$/, '')) || 'anh';
    const name = `${new Date().toISOString().slice(0, 10)}-${base}-${Date.now().toString(36)}${ext}`;
    const path = `public/images/${name}`;
    setStatus(st, `Đang tải ảnh ${esc(file.name)} lên GitHub…`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await putFile(path, b64encodeBytes(bytes), `Anh: ${name}`);
      // Bài công khai nằm ở posts/<slug>.html nên lùi một cấp; bài riêng tư hiện ở private.html (gốc blog)
      const src = visibility() === 'private' ? `images/${name}` : `../images/${name}`;
      insertAtCursor(`\n![${base}](${src})\n`);
      setStatus(st, `🖼️ Đã tải ảnh lên và chèn vào bài. Ảnh hiện sau khi blog dựng lại (~1 phút kể từ lúc đăng bài).`, 'ok');
    } catch (err) {
      setStatus(st, `❌ Tải ảnh thất bại: ${esc(err.message)}`, 'err');
    }
  }

  // ---------- Thanh công cụ Markdown ----------
  function insertAtCursor(text) {
    const ta = $('f-body');
    const start = ta.selectionStart; const end = ta.selectionEnd;
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = start + text.length;
    onEdit();
  }
  function wrapSelection(before, after, placeholder) {
    const ta = $('f-body');
    const start = ta.selectionStart; const end = ta.selectionEnd;
    const sel = ta.value.slice(start, end) || placeholder;
    ta.value = ta.value.slice(0, start) + before + sel + after + ta.value.slice(end);
    ta.focus();
    ta.selectionStart = start + before.length;
    ta.selectionEnd = start + before.length + sel.length;
    onEdit();
  }
  function prefixLines(prefix) {
    const ta = $('f-body');
    const start = ta.selectionStart;
    const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
    ta.value = ta.value.slice(0, lineStart) + prefix + ta.value.slice(lineStart);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = start + prefix.length;
    onEdit();
  }

  // ---------- Khởi tạo ----------
  function init() {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_CFG) || 'null');
      if (saved) { $('cfg-owner').value = saved.owner || 'lawfulbytes'; $('cfg-repo').value = saved.repo || 'blog-hieulab'; }
      const token = localStorage.getItem(LS_TOKEN);
      if (token) $('cfg-token').value = token;
    } catch (e) { /* bỏ qua */ }

    $('f-date').value = new Date().toISOString().slice(0, 10);
    restoreDraft();
    if (!$('f-date').value) $('f-date').value = new Date().toISOString().slice(0, 10);
    syncVisibility();
    renderPreview();

    ['f-title', 'f-date', 'f-tags', 'f-desc', 'f-body'].forEach((id) => $(id).addEventListener('input', onEdit));
    document.querySelectorAll('input[name="visibility"]').forEach((r) => r.addEventListener('change', syncVisibility));

    $('btn-connect').addEventListener('click', async () => { if (await connect(true)) listPosts(); });
    $('btn-logout').addEventListener('click', () => {
      localStorage.removeItem(LS_TOKEN);
      $('cfg-token').value = '';
      $('btn-logout').hidden = true;
      setStatus($('connect-status'), 'Đã đăng xuất, token đã xoá khỏi trình duyệt này.');
    });
    $('btn-publish').addEventListener('click', publish);
    $('btn-refresh').addEventListener('click', listPosts);
    $('btn-new').addEventListener('click', () => {
      if (($('f-title').value || $('f-body').value) && !confirm('Xoá nháp hiện tại để viết bài mới?')) return;
      editing = null;
      $('f-title').value = ''; $('f-tags').value = ''; $('f-desc').value = ''; $('f-body').value = '';
      $('f-date').value = new Date().toISOString().slice(0, 10);
      document.querySelector('input[name="visibility"][value="public"]').checked = true;
      localStorage.removeItem(LS_DRAFT);
      syncVisibility(); showEditing(); renderPreview();
      $('publish-status').hidden = true;
      $('f-title').focus();
    });

    document.querySelectorAll('.toolbar button[data-md]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.md;
        if (kind === 'bold') wrapSelection('**', '**', 'chữ đậm');
        else if (kind === 'italic') wrapSelection('*', '*', 'chữ nghiêng');
        else if (kind === 'h2') prefixLines('## ');
        else if (kind === 'h3') prefixLines('### ');
        else if (kind === 'quote') prefixLines('> ');
        else if (kind === 'list') prefixLines('- ');
        else if (kind === 'link') wrapSelection('[', '](https://)', 'chữ liên kết');
        else if (kind === 'code') insertAtCursor('\n```\ncode ở đây\n```\n');
      });
    });
    $('btn-image').addEventListener('click', () => $('f-image').click());
    $('f-image').addEventListener('change', (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) uploadImage(file);
    });

    if ($('cfg-token').value) connect(false).then((ok) => { if (ok) listPosts(); });
  }

  // Cho phép test mã hóa bằng Node (không ảnh hưởng trình duyệt)
  if (typeof module !== 'undefined' && module.exports) module.exports = { sealPost, unsealPost, markdown, slugify };

  if (typeof document !== 'undefined' && document.getElementById('f-body')) init();
})();
