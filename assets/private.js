(() => {
  const form = document.getElementById('unlock-form');
  const err = document.getElementById('unlock-error');
  const area = document.getElementById('private-area');
  const blobs = window.__PRIVATE_BLOBS__ || [];
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  async function decrypt(blob, password) {
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64(blob.salt), iterations: blob.iter, hash: 'SHA-256' },
      baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const data = b64(blob.data); const tag = b64(blob.tag);
    const joined = new Uint8Array(data.length + tag.length);
    joined.set(data); joined.set(tag, data.length);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(blob.iv) }, key, joined);
    return JSON.parse(new TextDecoder().decode(plain));
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    const password = document.getElementById('unlock-password').value;
    if (!blobs.length) { area.innerHTML = '<p>Chưa có bài riêng tư nào được xuất bản.</p>'; return; }
    try {
      const posts = [];
      for (const b of blobs) posts.push(await decrypt(b, password));
      form.hidden = true;
      const showList = () => {
        area.innerHTML = posts.map((p, i) => {
          const d = new Date(p.date + 'T00:00:00');
          return `<article class="card private-item" data-i="${i}"><div class="card-date"><strong>${isNaN(d) ? '—' : String(d.getDate()).padStart(2, '0')}</strong><span>${isNaN(d) ? '' : 'Th' + (d.getMonth() + 1) + ' · ' + d.getFullYear()}</span></div>
<div><h2>${esc(p.title)}</h2><p class="meta">${esc(p.date)}${p.tags?.length ? ' ' + p.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join(' ') : ''}</p><span class="read-link">Mở bài riêng tư →</span></div></article>`;
        }).join('')
          + '<p><button class="btn" id="lock-btn" type="button">🔒 Khóa lại</button></p>';
        area.querySelectorAll('.private-item').forEach((el) => el.addEventListener('click', () => {
          const p = posts[+el.dataset.i];
          area.innerHTML = `<p><a href="#" id="back-list">← Danh sách bài riêng tư</a></p><article class="post"><h1>${esc(p.title)}</h1><p class="meta">${esc(p.date)}</p><div class="content">${p.html}</div></article>`;
          document.getElementById('back-list').addEventListener('click', (ev) => { ev.preventDefault(); showList(); });
        }));
        document.getElementById('lock-btn').addEventListener('click', () => location.reload());
      };
      showList();
    } catch (_) {
      err.hidden = false;
    }
  });
})();
