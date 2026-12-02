---
name: self-coder
description: Membaca, mengedit, membuat file/skill baru di proyek bot WhatsApp, memasang library npm, dan me-restart bot secara aman dengan validasi sintaks otomatis.
---
# Self-Coder Skill

Gunakan tool berikut saat pengguna meminta mengubah kode bot, menambah fitur baru, memperbaiki bug, atau membuat skill baru:
1. `list_files` — Lihat struktur file proyek bot (opsional `dir`).
2. `read_file` — Selalu baca isi file terlebih dahulu sebelum mengubahnya agar tidak merusak kode yang sudah ada.
3. `edit_file` — Ubah bagian tertentu dari file dengan mencocokkan `oldText` yang persis lalu menggantinya dengan `newText`.
4. `write_file` — Buat file baru (misalnya `workspace/skills/<nama>/SKILL.md` atau modul baru di `lib/`) atau tulis ulang file jika diperlukan.
5. `install_package` — Pasang library npm baru jika fitur membutuhkan package tambahan.
6. `restart_bot` — Restart worker bot setelah mengubah `index.js`, `setting.js`, atau file di `lib/` (untuk `handler.js` sudah hot-reload, tapi restart tetap aman dilakukan).

Aturan keamanan:
- Setiap perubahan file `.js` otomatis diperiksa dengan `node --check` dan file `.json` divalidasi dengan `JSON.parse` sebelum disimpan.
- Folder `session/`, `node_modules/`, `data/`, dan `.git/` dilindungi dan tidak bisa diubah.
- Setelah selesai mengubah file, jelaskan secara singkat file apa yang diubah dan apakah bot sedang restart.
