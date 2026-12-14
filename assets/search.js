(async () => {
  const box = document.getElementById('search-box');
  const out = document.getElementById('search-results');
  const index = await (await fetch('search-index.json')).json();
  const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  function render(list) {
    out.innerHTML = list.length ? list.map((p) => `<article class="card"><h2><a href="${p.url}">${esc(p.title)}</a></h2><p class="meta">${p.date}</p><p>${esc(p.text.slice(0, 180))}…</p></article>`).join('')
      : '<p>Không tìm thấy bài nào.</p>';
  }
  render(index);
  box.addEventListener('input', () => {
    const q = norm(box.value.trim());
    if (!q) return render(index);
    render(index.filter((p) => norm(p.title + ' ' + p.tags.join(' ') + ' ' + p.text).includes(q)));
  });
})();
