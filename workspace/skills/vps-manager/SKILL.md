---
name: vps-manager
description: Mengelola VPS Ubuntu 22.04 (6 Jam + Tailscale) melalui GitHub Actions. Gunakan saat pengguna bertanya status VPS, minta menyalakan VPS, melihat daftar Tailscale, atau mematikan VPS.
---
# VPS Manager Skill

Gunakan tool `vps_control` saat pengguna meminta:
- Cek status VPS aktif (`action: "status"`)
- Menyalakan VPS Ubuntu 22.04 baru (`action: "start"`)
- Melihat daftar device Tailscale (`action: "list"`)
- Mematikan VPS aktif (`action: "stop"`)

Sajikan hasil secara ringkas dan jelas (IP, Port, User, Pass, dan perintah SSH jika online).
