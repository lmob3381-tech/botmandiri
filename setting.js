// ============================================================
// PENGATURAN BOT WHATSAPP
// Edit bagian di bawah ini sesuai kebutuhan kamu.
// ============================================================

const setting = {
  // --- 1. IDENTITAS BOT ---
  name: "ILMI-BOTZ",            // Nama bot yang tampil di .menu
  owner: "6287848666980",       // Nomor WhatsApp owner (pakai kode negara 62, tanpa + atau spasi)

  // --- 2. LOGIN PAIRING CODE ---
  pairingCode: "ILMI-BOTZ",     // Kode pairing custom (8 huruf/angka, tanda "-" otomatis dirapikan)
  botNumber: "",                // Opsional: isi nomor WA bot (contoh: "6281234567890").
                                // Biarkan "" jika ingin mengetik nomor lewat terminal/console.

  // --- 3. KEAMANAN & FITUR OTOMATIS ---
  cloudOwnerOnly: false,        // true = fitur VPS, Build APK, TTS, Render, Update, & kelola AI key hanya untuk owner
                                // false = semua orang bisa memakai fitur tersebut
  autoTiktok: true,             // true = kirim link TikTok langsung otomatis download MP4

  // --- 4. AI AGENT PICOCLAW (GOOGLE AI STUDIO) ---
  ai: {
    enabled: true,              // true = chat biasa tanpa prefix (mis. "hai") langsung dijawab AI Agent
    replyInGroup: false,        // false = di grup hanya jawab jika bot di-tag atau pesan bot di-reply
                                // true = di grup menjawab semua pesan non-command

    // Daftar API Key Google AI Studio (bisa isi lebih dari 1 untuk cadangan/failover)
    // Bisa juga ditambah langsung lewat WhatsApp pakai perintah: .addaikey <api_key>
    apiKeys: [
      // [DISENSOR]
    ],

    // Urutan model Gemini (otomatis pindah ke model berikutnya jika limit/error)
    models: [
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite"
    ],

    // Gaya bicara AI Agent (opsional, boleh diubah sesuai selera)
    systemPrompt: "Kamu adalah ILMI-BOTZ, asisten AI Agent PicoClaw di WhatsApp. Jawab dengan bahasa Indonesia yang santai, ramah, jelas, dan ringkas. Gunakan skill/tool yang tersedia bila pengguna meminta aksi seperti kelola VPS, buat TTS, unduh TikTok, mencatat memori, atau mencari info di web."
  },

  // --- 5. PENGATURAN CLOUD & BUILDER (GITHUB + TAILSCALE) ---
  cloud: {
    // Token GitHub (wajib punya izin: repo & workflow)
    githubPat: process.env.GITHUB_PAT || "[DISENSOR]",

    // Nama repositori GitHub untuk masing-masing fitur
    repoServer: process.env.REPO_SERVER || "server",                 // VPS Ubuntu 22.04 (6 Jam)
    repoBuild: process.env.REPO_BUILD || "lmob3381-tech/build",      // Build APK Android
    repoTts: process.env.REPO_TTS || "lmob3381-tech/win",            // Studio Voice TTS
    repoRender: process.env.REPO_RENDER || "lmob3381-tech/windows",  // Render Video JS

    // Kunci Tailscale untuk koneksi VPS
    tailscaleApiKey: process.env.TAILSCALE_API_KEY || "[DISENSOR]",
    tailscaleAuthKey: process.env.TAILSCALE_AUTH_KEY || "[DISENSOR]",

    // Akun SSH bawaan untuk VPS Ubuntu 22.04
    vpsSshUser: process.env.VPS_SSH_USER || "root",
    vpsSshPass: process.env.VPS_SSH_PASS || "[DISENSOR]",
    vpsSshPort: Number(process.env.VPS_SSH_PORT || 22)
  }
};

export default setting;
