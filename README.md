# Blog HieuLab

Blog cá nhân tĩnh, deploy GitHub Pages. **Bài nào để công khai mọi người mới đọc được; bài riêng tư đã mã hóa, chỉ mở được bằng mật khẩu blog.**

## Cách viết bài

### Viết trực tiếp trên web (dễ nhất)

Mở trang **`/admin.html`** của blog (ví dụ `https://lawfulbytes.github.io/blog-hieulab/admin.html`):

1. Tạo token GitHub một lần theo hướng dẫn ngay trên trang: vào [github.com/settings/tokens?type=beta](https://github.com/settings/tokens?type=beta) → Generate new token → Repository access chọn **Only select repositories** → repo `blog-hieulab` → Permissions → **Contents: Read and write** → Generate token. Dán token vào trang admin, bấm **Kết nối** (token chỉ lưu trong trình duyệt của bạn, chỉ gửi tới `api.github.com`).
2. Viết tiêu đề, thẻ, nội dung Markdown, xem trước trực tiếp bên cạnh; nút **Chèn ảnh** tải ảnh lên `public/images/` và chèn vào bài. Nháp tự lưu trong trình duyệt.
3. Chọn **Công khai** hoặc **Riêng tư** (riêng tư nhập thêm mật khẩu blog — bài được mã hóa AES-256-GCM ngay trên trình duyệt, chỉ bản mã hóa `posts-sealed/*.json` được đẩy lên GitHub).
4. Bấm **Đăng bài**, chờ khoảng 1 phút blog tự cập nhật. Mục **Bài đã đăng** trên trang admin cho phép sửa/xoá bài (bài riêng tư nhập mật khẩu blog để mở sửa).

### Bài công khai (viết file thủ công)

Tạo file Markdown trong `posts/`, đặt tên dạng `2026-12-14-ten-bai.md`:

```markdown
---
title: Tiêu đề bài
date: 2026-12-14
tags: [cong-viec, ghi-chep]
public: true
description: Mô tả ngắn hiện ở trang chủ (tuỳ chọn)
---

Nội dung bài. Hỗ trợ **đậm**, *nghiêng*, `code`, bảng, trích dẫn, ảnh, tiêu đề mục (tự sinh mục lục).
```

Ảnh trong bài: đặt file ảnh vào `public/images/` rồi chèn `![mô tả](images/ten-anh.jpg)` (bài công khai dùng đường dẫn `../images/...`).

### Bài riêng tư

1. Viết bài trong `posts-private/` (thư mục này **không commit**, đã có trong `.gitignore`), frontmatter giống trên, `public: false`.
2. Chạy `npm run seal` — bài được mã hóa AES-256-GCM thành `posts-sealed/*.json`. Chỉ file đã mã hóa này được commit, nên repo công khai cũng không lộ nội dung hay tiêu đề.
3. Push lên GitHub, trang `/private.html` sẽ có bài mới; nhập mật khẩu blog để đọc.

> Đừng để bài riêng tư dạng `.md` trong `posts/` — nếu repo công khai, ai cũng đọc được nguyên văn file đó.

## Mật khẩu blog

- Local: file `.blog-password` (không commit). Mật khẩu mẫu hiện tại nằm trong file đó — **hãy đổi ngay** thành mật khẩu của bạn.
- GitHub: thêm Secret tên `BLOG_PASSWORD` với **cùng mật khẩu** (Settings → Secrets and variables → Actions → New repository secret).
- Đổi mật khẩu: sửa `.blog-password` + Secret, chạy lại `npm run seal`, commit `posts-sealed/` mới, push.

## Chạy local

```bash
npm run seal     # niêm phong bài riêng tư (khi có bài mới/sửa bài riêng)
npm run build    # build ra dist/
npm run preview  # build + xem tại http://localhost:4173
```

Không cần cài thư viện nào, chỉ cần Node.js 18+.

## Đưa lên GitHub Pages (làm một lần)

1. Đăng nhập GitHub, tạo repo mới (ví dụ `blog-hieulab`). Repo công khai hay riêng tư đều được vì bài riêng tư chỉ commit bản mã hóa; lưu ý GitHub Pages từ repo riêng tư cần gói GitHub Pro.
2. Đẩy code lên:

```bash
git remote add origin https://github.com/<ten-github>/blog-hieulab.git
git push -u origin main
```

3. Thêm Secret `BLOG_PASSWORD` như trên.
4. Vào repo → Settings → Pages → Source: **GitHub Actions**.
5. Mỗi lần push bài mới, workflow `.github/workflows/pages.yml` tự build + deploy. Blog ở `https://<ten-github>.github.io/blog-hieulab/`.
6. Muốn dùng tên miền riêng (ví dụ `blog.hieulab.io.vn`): Settings → Pages → Custom domain, rồi thêm bản ghi CNAME `blog` trỏ về `<ten-github>.github.io` trên Cloudflare.

## Tính năng

Trang chủ, bài viết kèm mục lục, thẻ, tìm kiếm không dấu (chỉ bài công khai), RSS bài công khai (`rss.xml`), chế độ tối, đọc tốt trên điện thoại, khu riêng tư mở khóa bằng mật khẩu giải mã ngay trên trình duyệt.

## Bảo mật bài riêng tư

Mã hóa AES-256-GCM, khóa suy ra từ mật khẩu bằng PBKDF2-HMAC-SHA256 310.000 vòng, mỗi bài một salt/IV ngẫu nhiên. Trên GitHub và GitHub Pages chỉ tồn tại bản mã hóa. Độ an toàn phụ thuộc mật khẩu: đặt mật khẩu dài, khó đoán.
