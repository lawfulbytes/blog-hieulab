(async () => {
  const box = document.getElementById('search-box');
  const out = document.getElementById('search-results');
  const index = await (await fetch('search-index.json')).json();
  const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  function render(list) {
    out.innerHTML = list.length ? list.map((p) => {
      const d = new Date(p.date + 'T00:00:00');
      return `<article class="card"><div class="card-date"><strong>${isNaN(d) ? '—' : String(d.getDate()).padStart(2, '0')}</strong><span>${isNaN(d) ? '' : 'Th' + (d.getMonth() + 1) + ' · ' + d.getFullYear()}</span></div>
<div><h2><a href="${p.url}">${esc(p.title)}</a></h2><p class="meta">${esc(p.date)}${p.tags?.length ? ' ' + p.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join(' ') : ''}</p><p>${esc(p.text.slice(0, 240))}…</p><a class="read-link" href="${p.url}">Đọc bài viết →</a></div></article>`;
    }).join('') : '<p>Không tìm thấy bài nào.</p>';
  }
  render(index);
  box.addEventListener('input', () => {
    const q = norm(box.value.trim());
    if (!q) return render(index);
    render(index.filter((p) => norm(p.title + ' ' + p.tags.join(' ') + ' ' + p.text).includes(q)));
  });
})();
