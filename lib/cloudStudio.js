import axios from "axios";
import AdmZip from "adm-zip";
import path from "path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const VPS_WORKFLOW_FILENAME = "vps-ubuntu22.yml";
const VPS_HOSTNAME_PREFIX = "gh-vps-";

export const VOICE_PRESETS = [
  { group: "Serius / Dokumenter (Cinema Deep)", id: "char_dokumenter", desc: "Brian Multilingual (-3Hz, +0%)" },
  { group: "Serius / Dokumenter (Cinema Deep)", id: "id_brian_narrator", desc: "Brian Multilingual (-2Hz, +3%)" },
  { group: "Serius / Dokumenter (Cinema Deep)", id: "id_florian_tech", desc: "Florian Multilingual (-1Hz, +5%)" },
  { group: "Serius / Dokumenter (Cinema Deep)", id: "id_ardi_cinema", desc: "Ardi Indonesia (-4Hz, -2%)" },
  { group: "Serius / Dokumenter (Cinema Deep)", id: "char_mekanik_ahli", desc: "Ardi Indonesia (-2Hz, +4%)" },

  { group: "Studio Warm (Hangat & Ulasan Tekno)", id: "id_andrew_studio", desc: "Andrew Multilingual (+0Hz, +4%)" },
  { group: "Studio Warm (Hangat & Ulasan Tekno)", id: "char_ulasan_tekno", desc: "Andrew Multilingual (-1Hz, +8%)" },
  { group: "Studio Warm (Hangat & Ulasan Tekno)", id: "id_remy_docu", desc: "Remy Multilingual (-1Hz, +3%)" },
  { group: "Studio Warm (Hangat & Ulasan Tekno)", id: "id_ardi_pro", desc: "Ardi Indonesia (-1Hz, +5%)" },
  { group: "Studio Warm (Hangat & Ulasan Tekno)", id: "id_ardi_fast", desc: "Ardi Indonesia (+0Hz, +14%)" },

  { group: "Suara Wanita Natural (Crisp & Warm)", id: "id_ava_studio", desc: "Ava Multilingual (+0Hz, +2%)" },
  { group: "Suara Wanita Natural (Crisp & Warm)", id: "id_emma_story", desc: "Emma Multilingual (+1Hz, +2%)" },
  { group: "Suara Wanita Natural (Crisp & Warm)", id: "id_seraphina_calm", desc: "Seraphina Multilingual (+0Hz, +0%)" },
  { group: "Suara Wanita Natural (Crisp & Warm)", id: "id_vivienne_soft", desc: "Vivienne Multilingual (+0Hz, +0%)" },
  { group: "Suara Wanita Natural (Crisp & Warm)", id: "char_instruktur", desc: "Gadis Indonesia (+0Hz, +5%)" },
  { group: "Suara Wanita Natural (Crisp & Warm)", id: "id_gadis_news", desc: "Gadis Indonesia (-1Hz, +6%)" },
  { group: "Suara Wanita Natural (Crisp & Warm)", id: "id_gadis_natural", desc: "Gadis Indonesia (+0Hz, +4%)" },
  { group: "Suara Wanita Natural (Crisp & Warm)", id: "id_gadis_ceria", desc: "Gadis Indonesia (+3Hz, +10%)" },

  { group: "Preset Internasional (English)", id: "eleven_adam", desc: "Christopher (-3Hz, +2%)" },
  { group: "Preset Internasional (English)", id: "eleven_callum", desc: "Ryan UK (-2Hz, +2%)" },
  { group: "Preset Internasional (English)", id: "eleven_josh", desc: "Guy (-2Hz, +3%)" },
  { group: "Preset Internasional (English)", id: "eleven_antoni", desc: "Eric (-1Hz, +4%)" },
  { group: "Preset Internasional (English)", id: "eleven_rachel", desc: "Aria (+0Hz, +2%)" },
  { group: "Preset Internasional (English)", id: "eleven_bella", desc: "Jenny (+1Hz, +0%)" },
  { group: "Preset Internasional (English)", id: "eleven_charlotte", desc: "Sonia UK (+0Hz, +2%)" }
];

export const VOICE_PRESET_IDS = new Set(VOICE_PRESETS.map((v) => v.id));

const APK_BUILD_WORKFLOW_YML = `name: Universal Android APK Builder

on:
  workflow_dispatch:
    inputs:
      project_name:
        description: 'Nama proyek aplikasi'
        required: false
        default: 'app'
      build_mode:
        description: 'Mode build APK (debug atau release)'
        required: false
        default: 'debug'

permissions:
  contents: write
  actions: read

jobs:
  build-apk:
    runs-on: ubuntu-latest
    timeout-minutes: 30

    steps:
      - name: Checkout Repository
        uses: actions/checkout@v5

      - name: Setup JDK 17
        uses: actions/setup-java@v5
        with:
          distribution: 'temurin'
          java-version: '17'

      - name: Setup Android SDK (Native Runner SDK)
        run: |
          SDK_DIR="\${ANDROID_HOME:-\${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
          if [ ! -d "$SDK_DIR" ]; then
            echo "Android SDK bawaan tidak ditemukan di $SDK_DIR!"
            exit 1
          fi
          echo "ANDROID_HOME=$SDK_DIR" >> "$GITHUB_ENV"
          echo "ANDROID_SDK_ROOT=$SDK_DIR" >> "$GITHUB_ENV"
          CMDLINE_BIN="$(find "$SDK_DIR/cmdline-tools" -maxdepth 3 -name sdkmanager -type f 2>/dev/null | head -n 1)"
          if [ -n "$CMDLINE_BIN" ]; then
            echo "$(dirname "$CMDLINE_BIN")" >> "$GITHUB_PATH"
            yes | "$CMDLINE_BIN" --sdk_root="$SDK_DIR" --licenses >/dev/null 2>&1 || true
          fi
          echo "$SDK_DIR/platform-tools" >> "$GITHUB_PATH"
          echo "Android SDK Ready: $SDK_DIR"

      - name: Extract & Normalize Source Payload
        run: |
          mkdir -p "$RUNNER_TEMP/work_src"
          if [ -f "source_payload.zip" ]; then
            unzip -q -o "source_payload.zip" -d "$RUNNER_TEMP/work_src"
          else
            echo "File source_payload.zip tidak ditemukan di repositori!"
            exit 1
          fi

          cd "$RUNNER_TEMP/work_src"
          rm -rf __MACOSX .DS_Store

          while [ "$(find . -mindepth 1 -maxdepth 1 ! -name '.*' | wc -l)" -eq 1 ] && [ "$(find . -mindepth 1 -maxdepth 1 -type d ! -name '.*' | wc -l)" -eq 1 ]; do
            SUBDIR="$(find . -mindepth 1 -maxdepth 1 -type d ! -name '.*')"
            shopt -s dotglob nullglob
            mv "$SUBDIR"/* .
            rmdir "$SUBDIR"
          done

          echo "=== Struktur Root Proyek ==="
          ls -la

      - name: Build APK (Auto-Detect Gradle / Flutter / Capacitor / Web HTML)
        env:
          BUILD_MODE: \${{ github.event.inputs.build_mode || 'debug' }}
        run: |
          cd "$RUNNER_TEMP/work_src"
          mkdir -p "$RUNNER_TEMP/apk_out"

          MODE_LOWER="$(echo "\${BUILD_MODE:-debug}" | tr '[:upper:]' '[:lower:]')"
          if [ "$MODE_LOWER" = "release" ]; then
            GRADLE_TASK="assembleRelease"
            FLUTTER_FLAG="--release"
          else
            MODE_LOWER="debug"
            GRADLE_TASK="assembleDebug"
            FLUTTER_FLAG="--debug"
          fi
          echo ">>> Mode Build APK: \${MODE_LOWER} (Task: \${GRADLE_TASK}) <<<"

          if [ -f "pubspec.yaml" ]; then
            echo ">>> Mendeteksi Proyek Flutter <<<"
            git clone --depth 1 -b stable https://github.com/flutter/flutter.git "$RUNNER_TEMP/flutter"
            export PATH="$RUNNER_TEMP/flutter/bin:$PATH"
            flutter config --no-analytics
            if [ ! -d "android" ] || [ ! -f "android/gradlew" ]; then
              flutter create --platforms=android .
            fi
            if [ -f "scripts/configure_android.py" ]; then
              python3 scripts/configure_android.py
            fi
            flutter pub get
            flutter build apk $FLUTTER_FLAG --target-platform android-arm,android-arm64
            if [ -f "build/app/outputs/flutter-apk/app-\${MODE_LOWER}.apk" ]; then
              cp "build/app/outputs/flutter-apk/app-\${MODE_LOWER}.apk" "$RUNNER_TEMP/apk_out/"
            else
              find build/app/outputs/flutter-apk -name "*.apk" -exec cp {} "$RUNNER_TEMP/apk_out/" \\;
            fi

          elif [ -f "package.json" ] && [ ! -f "build.gradle" ] && [ ! -f "build.gradle.kts" ]; then
            echo ">>> Mendeteksi Proyek Node / Web / Capacitor <<<"
            npm install --legacy-peer-deps || true
            if [ -f "ionic.config.json" ] || grep -q '"build"' package.json; then
              npm run build || true
            fi
            if [ ! -d "android" ]; then
              WEB_DIR="dist"
              [ ! -d "$WEB_DIR" ] && [ -d "build" ] && WEB_DIR="build"
              [ ! -d "$WEB_DIR" ] && [ -d "www" ] && WEB_DIR="www"
              if [ ! -d "$WEB_DIR" ]; then
                mkdir -p www_auto
                find . -maxdepth 1 -type f \\( -name "*.html" -o -name "*.js" -o -name "*.css" -o -name "*.png" -o -name "*.jpg" \\) -exec cp {} www_auto/ \\;
                WEB_DIR="www_auto"
              fi
              npm install @capacitor/core @capacitor/cli @capacitor/android --no-save
              npx cap init "\${{ github.event.inputs.project_name || 'App' }}" "com.builder.app" --web-dir "$WEB_DIR" || true
              npx cap add android || true
            fi
            npx cap sync android || true
            cd android
            rm -f local.properties
            echo "sdk.dir=$ANDROID_HOME" > local.properties
            chmod +x gradlew || true
            sed -i 's/\\r$//' gradlew 2>/dev/null || true
            ./gradlew $GRADLE_TASK --no-daemon --stacktrace
            find . -path "*/outputs/apk/*.apk" -exec cp {} "$RUNNER_TEMP/apk_out/" \\;

          elif [ -f "index.html" ] && [ ! -f "build.gradle" ] && [ ! -f "build.gradle.kts" ] && [ ! -d "app" ]; then
            echo ">>> Mendeteksi Proyek HTML5 Murni -> Membungkus jadi WebView APK <<<"
            mkdir -p www_app
            find . -mindepth 1 -maxdepth 1 ! -name "www_app" -exec cp -r {} www_app/ \\;
            npm init -y
            npm install @capacitor/core @capacitor/cli @capacitor/android
            npx cap init "\${{ github.event.inputs.project_name || 'WebApp' }}" "com.webview.autapk" --web-dir www_app
            npx cap add android
            npx cap copy android
            cd android
            rm -f local.properties
            echo "sdk.dir=$ANDROID_HOME" > local.properties
            chmod +x gradlew
            ./gradlew $GRADLE_TASK --no-daemon
            find . -path "*/outputs/apk/*.apk" -exec cp {} "$RUNNER_TEMP/apk_out/" \\;

          else
            echo ">>> Mendeteksi Proyek Android Gradle <<<"
            if [ ! -f "build.gradle" ] && [ ! -f "build.gradle.kts" ] && [ ! -f "settings.gradle" ] && [ ! -f "settings.gradle.kts" ]; then
              FOUND_GRADLE="$(find . -maxdepth 2 \\( -name "settings.gradle*" -o -name "build.gradle*" \\) | head -n 1)"
              if [ -n "$FOUND_GRADLE" ]; then
                cd "$(dirname "$FOUND_GRADLE")"
              fi
            fi

            rm -f local.properties
            echo "sdk.dir=$ANDROID_HOME" > local.properties

            if [ -f "gradlew" ]; then
              sed -i 's/\\r$//' gradlew || true
              chmod +x gradlew
            fi

            TARGET_GRADLE="8.11.1"
            if [ -f "gradle/wrapper/gradle-wrapper.properties" ]; then
              PROP_VER="$(grep -oE 'gradle-[0-9]+\\.[0-9]+(\\.[0-9]+)?' gradle/wrapper/gradle-wrapper.properties | head -n 1 | sed 's/^gradle-//')"
              if [ -n "$PROP_VER" ]; then
                TARGET_GRADLE="$PROP_VER"
              fi
            fi

            if [ ! -f "gradlew" ] || [ ! -f "gradle/wrapper/gradle-wrapper.jar" ]; then
              echo ">>> Menyiapkan Gradle Wrapper versi $TARGET_GRADLE <<<"
              gradle wrapper --gradle-version "$TARGET_GRADLE" || gradle wrapper --gradle-version 8.11.1 || true
              [ -f "gradlew" ] && chmod +x gradlew
            fi

            run_gradle_build() {
              if [ -f "gradlew" ] && [ -f "gradle/wrapper/gradle-wrapper.jar" ]; then
                ./gradlew $GRADLE_TASK --no-daemon --stacktrace 2>&1 | tee "$RUNNER_TEMP/gradle_build.log"
                return \${PIPESTATUS[0]}
              else
                gradle $GRADLE_TASK --no-daemon --stacktrace 2>&1 | tee "$RUNNER_TEMP/gradle_build.log"
                return \${PIPESTATUS[0]}
              fi
            }

            if ! run_gradle_build; then
              REQ_VER="$(grep -oE 'Minimum supported Gradle version is [0-9]+\\.[0-9]+(\\.[0-9]+)?' "$RUNNER_TEMP/gradle_build.log" | tail -n 1 | grep -oE '[0-9]+\\.[0-9]+(\\.[0-9]+)?')"
              if [ -n "$REQ_VER" ]; then
                echo ">>> AGP meminta Gradle minimal versi $REQ_VER — otomatis upgrade wrapper & retry! <<<"
                if [ -f "gradle/wrapper/gradle-wrapper.properties" ]; then
                  sed -i -E "s|gradle-[0-9]+\\.[0-9]+(\\.[0-9]+)?-(all|bin)\\.zip|gradle-\${REQ_VER}-bin.zip|g" gradle/wrapper/gradle-wrapper.properties
                else
                  gradle wrapper --gradle-version "$REQ_VER" || true
                fi
                [ -f "gradlew" ] && chmod +x gradlew
                run_gradle_build
              else
                exit 1
              fi
            fi

            find . -path "*/outputs/apk/*.apk" -exec cp {} "$RUNNER_TEMP/apk_out/" \\;
            if [ -z "$(ls -A "$RUNNER_TEMP/apk_out/")" ]; then
              find . -name "*.apk" -exec cp {} "$RUNNER_TEMP/apk_out/" \\;
            fi
          fi

          if [ -z "$(ls -A "$RUNNER_TEMP/apk_out/")" ]; then
            echo "Gagal menemukan file APK hasil build!"
            exit 1
          fi

          if [ "$MODE_LOWER" = "release" ]; then
            echo ">>> Memeriksa & Menandatangani (Auto-Sign) APK Release <<<"
            SDK_DIR="\${ANDROID_HOME:-\${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
            BT_DIR="$(ls -d "$SDK_DIR"/build-tools/* 2>/dev/null | sort -V | tail -n 1)"
            ZIPALIGN_BIN="$BT_DIR/zipalign"
            APKSIGNER_BIN="$BT_DIR/apksigner"
            KEYSTORE_PATH="$RUNNER_TEMP/release_auto.jks"

            if [ -x "$APKSIGNER_BIN" ]; then
              for APK_FILE in "$RUNNER_TEMP/apk_out"/*.apk; do
                [ -f "$APK_FILE" ] || continue
                if "$APKSIGNER_BIN" verify "$APK_FILE" >/dev/null 2>&1; then
                  echo "APK sudah tertanda tangan: $(basename "$APK_FILE")"
                  continue
                fi
                if [ ! -f "$KEYSTORE_PATH" ]; then
                  keytool -genkeypair -v -keystore "$KEYSTORE_PATH" -storepass android123 -keypass android123 -alias releasekey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Release, OU=Dev, O=AutoBuilder, L=ID, ST=ID, C=ID"
                fi
                BASE_NAME="$(basename "$APK_FILE" .apk)"
                BASE_NAME="\${BASE_NAME%-unsigned}"
                ALIGNED_APK="$RUNNER_TEMP/\${BASE_NAME}-aligned.apk"
                SIGNED_APK="$RUNNER_TEMP/apk_out/\${BASE_NAME}-signed.apk"
                if [ -x "$ZIPALIGN_BIN" ]; then
                  "$ZIPALIGN_BIN" -f -p 4 "$APK_FILE" "$ALIGNED_APK"
                else
                  cp "$APK_FILE" "$ALIGNED_APK"
                fi
                "$APKSIGNER_BIN" sign --ks "$KEYSTORE_PATH" --ks-key-alias releasekey --ks-pass pass:android123 --key-pass pass:android123 --out "$SIGNED_APK" "$ALIGNED_APK"
                "$APKSIGNER_BIN" verify "$SIGNED_APK"
                rm -f "$APK_FILE" "$ALIGNED_APK" "$RUNNER_TEMP/apk_out"/*.idsig
                echo "APK Release berhasil di-sign: $(basename "$SIGNED_APK")"
              done
            else
              echo "Peringatan: apksigner tidak ditemukan di $BT_DIR, melewati auto-sign."
            fi
          fi

          ls -lh "$RUNNER_TEMP/apk_out/"

      - name: Upload Compiled APK Artifact
        uses: actions/upload-artifact@v5
        with:
          name: compiled-apk
          path: \${{ runner.temp }}/apk_out/*.apk
          if-no-files-found: error
          retention-days: 7
`;

const TTS_WORKFLOW_YML = `name: Serverless Studio Voice Engine

on:
  workflow_dispatch:
    inputs:
      text:
        description: "Teks narasi yang akan dikonversi menjadi suara"
        required: true
        type: string
      voice:
        description: "ID preset model suara (mis. char_dokumenter, id_brian_narrator)"
        required: false
        default: "char_dokumenter"
        type: string
      filename:
        description: "Nama file output tanpa ekstensi .mp3"
        required: false
        default: "output_audio"
        type: string

permissions:
  contents: read

jobs:
  render-voice:
    runs-on: ubuntu-latest
    timeout-minutes: 5

    steps:
      - name: Install Studio Voice Engine
        run: |
          pip3 install --quiet edge-tts gTTS imageio-ffmpeg --break-system-packages || pip3 install --quiet edge-tts gTTS imageio-ffmpeg

      - name: Synthesize & Master Studio Audio (FFmpeg EQ + Compressor)
        env:
          TTS_TEXT: \${{ inputs.text }}
          TTS_MODEL_KEY: \${{ inputs.voice }}
          TTS_FILENAME: \${{ inputs.filename }}
        run: |
          python3 - << 'EOF'
          import os
          import re
          import subprocess, imageio_ffmpeg
          import sys

          VOICE_STOCK_MODELS = {
              "char_dokumenter":   {"voice": "en-US-BrianMultilingualNeural",     "pitch": "-3Hz", "rate": "+0%",  "preset": "cinema_deep"},
              "id_brian_narrator": {"voice": "en-US-BrianMultilingualNeural",     "pitch": "-2Hz", "rate": "+3%",  "preset": "cinema_deep"},
              "id_florian_tech":   {"voice": "de-DE-FlorianMultilingualNeural",   "pitch": "-1Hz", "rate": "+5%",  "preset": "cinema_deep"},
              "id_ardi_cinema":    {"voice": "id-ID-ArdiNeural",                  "pitch": "-4Hz", "rate": "-2%",  "preset": "cinema_deep"},
              "char_mekanik_ahli": {"voice": "id-ID-ArdiNeural",                  "pitch": "-2Hz", "rate": "+4%",  "preset": "cinema_deep"},
              "id_remy_docu":      {"voice": "fr-FR-RemyMultilingualNeural",      "pitch": "-1Hz", "rate": "+3%",  "preset": "studio_warm"},
              "char_ulasan_tekno": {"voice": "en-US-AndrewMultilingualNeural",    "pitch": "-1Hz", "rate": "+8%",  "preset": "studio_warm"},
              "id_andrew_studio":  {"voice": "en-US-AndrewMultilingualNeural",    "pitch": "+0Hz", "rate": "+4%",  "preset": "studio_warm"},
              "id_ardi_pro":       {"voice": "id-ID-ArdiNeural",                  "pitch": "-1Hz", "rate": "+5%",  "preset": "studio_warm"},
              "id_ardi_fast":      {"voice": "id-ID-ArdiNeural",                  "pitch": "+0Hz", "rate": "+14%", "preset": "studio_crisp"},
              "id_ava_studio":     {"voice": "en-US-AvaMultilingualNeural",       "pitch": "+0Hz", "rate": "+2%",  "preset": "studio_crisp"},
              "id_emma_story":     {"voice": "en-US-EmmaMultilingualNeural",      "pitch": "+1Hz", "rate": "+2%",  "preset": "studio_crisp"},
              "id_seraphina_calm": {"voice": "de-DE-SeraphinaMultilingualNeural", "pitch": "+0Hz", "rate": "+0%",  "preset": "studio_crisp"},
              "id_vivienne_soft":  {"voice": "fr-FR-VivienneMultilingualNeural",  "pitch": "+0Hz", "rate": "+0%",  "preset": "studio_crisp"},
              "char_instruktur":   {"voice": "id-ID-GadisNeural",                 "pitch": "+0Hz", "rate": "+5%",  "preset": "studio_warm"},
              "id_gadis_news":     {"voice": "id-ID-GadisNeural",                 "pitch": "-1Hz", "rate": "+6%",  "preset": "studio_warm"},
              "id_gadis_natural":  {"voice": "id-ID-GadisNeural",                 "pitch": "+0Hz", "rate": "+4%",  "preset": "studio_crisp"},
              "id_gadis_ceria":    {"voice": "id-ID-GadisNeural",                 "pitch": "+3Hz", "rate": "+10%", "preset": "studio_crisp"},
              "eleven_adam":       {"voice": "en-US-ChristopherNeural",           "pitch": "-3Hz", "rate": "+2%",  "preset": "cinema_deep"},
              "eleven_antoni":     {"voice": "en-US-EricNeural",                  "pitch": "-1Hz", "rate": "+4%",  "preset": "studio_warm"},
              "eleven_josh":       {"voice": "en-US-GuyNeural",                   "pitch": "-2Hz", "rate": "+3%",  "preset": "studio_warm"},
              "eleven_callum":     {"voice": "en-GB-RyanNeural",                  "pitch": "-2Hz", "rate": "+2%",  "preset": "cinema_deep"},
              "eleven_rachel":     {"voice": "en-US-AriaNeural",                  "pitch": "+0Hz", "rate": "+2%",  "preset": "studio_crisp"},
              "eleven_bella":      {"voice": "en-US-JennyNeural",                 "pitch": "+1Hz", "rate": "+0%",  "preset": "studio_crisp"},
              "eleven_charlotte":  {"voice": "en-GB-SoniaNeural",                 "pitch": "+0Hz", "rate": "+2%",  "preset": "studio_crisp"},
          }

          AUDIO_MASTERING_FILTERS = {
              "studio_warm":  "highpass=f=75,equalizer=f=180:width_type=o:width=1.2:g=2.5,equalizer=f=3500:width_type=o:width=1.5:g=2.0,acompressor=threshold=-18dB:ratio=3:attack=15:release=150:makeup=2dB,alimiter=limit=0.95",
              "studio_crisp": "highpass=f=85,equalizer=f=220:width_type=o:width=1.2:g=1.5,equalizer=f=4500:width_type=o:width=1.5:g=3.0,acompressor=threshold=-16dB:ratio=2.8:attack=10:release=120:makeup=2dB,alimiter=limit=0.95",
              "cinema_deep":  "highpass=f=60,equalizer=f=130:width_type=o:width=1.0:g=4.0,equalizer=f=3200:width_type=o:width=1.5:g=2.2,acompressor=threshold=-20dB:ratio=3.5:attack=12:release=180:makeup=3dB,alimiter=limit=0.95",
          }

          text = os.environ.get("TTS_TEXT", "").strip()
          model_key = os.environ.get("TTS_MODEL_KEY", "char_dokumenter").strip() or "char_dokumenter"
          raw_filename = os.environ.get("TTS_FILENAME", "output_audio").strip() or "output_audio"

          if raw_filename.lower().endswith(".mp3"):
              raw_filename = raw_filename[:-4].strip()

          safe_filename = re.sub(r'[\\\\/*?:"<>|]+', "_", raw_filename)
          safe_filename = re.sub(r"\\s+", "_", safe_filename) or "output_audio"
          output_path = f"{safe_filename}.mp3"
          raw_mp3 = "/tmp/raw_tts_unmastered.mp3"

          if not text:
              sys.exit(1)

          cfg = VOICE_STOCK_MODELS.get(model_key, VOICE_STOCK_MODELS["char_dokumenter"])
          candidates = [cfg, VOICE_STOCK_MODELS["id_ardi_pro"], VOICE_STOCK_MODELS["id_gadis_natural"]]
          success = False

          for cand in candidates:
              try:
                  subprocess.run(
                      [
                          "edge-tts",
                          "--voice", cand["voice"],
                          f"--pitch={cand['pitch']}",
                          f"--rate={cand['rate']}",
                          "--text", text,
                          "--write-media", raw_mp3,
                      ],
                      check=True,
                      timeout=45,
                  )
                  if os.path.isfile(raw_mp3) and os.path.getsize(raw_mp3) > 200:
                      af_filter = AUDIO_MASTERING_FILTERS.get(cand["preset"], AUDIO_MASTERING_FILTERS["cinema_deep"])
                      subprocess.run(
                          [
                              imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-i", raw_mp3,
                              "-af", af_filter,
                              "-ar", "44100", "-ac", "2", "-b:a", "192k",
                              output_path,
                          ],
                          check=True,
                      )
                      os.remove(raw_mp3)
                      success = True
                      break
              except Exception:
                  pass

          if not success:
              sys.exit(1)
          EOF

      - name: Upload MP3 to GitHub Artifacts
        uses: actions/upload-artifact@v4
        with:
          name: generated-audio
          path: "*.mp3"
          retention-days: 1
          if-no-files-found: error
`;

const VPS_WORKFLOW_YAML = `name: Temporary Ubuntu 22.04 VPS (6 Hours + Tailscale)

on:
  workflow_dispatch:
    inputs:
      hostname:
        description: 'Tailscale Hostname'
        required: true
        default: 'gh-vps-ubuntu22'
      ssh_pubkey:
        description: 'Client SSH Public Key (optional)'
        required: false
        default: ''
      ssh_pass:
        description: 'Fallback SSH Password'
        required: false
        default: '[DISENSOR]'
      ts_auth_key:
        description: 'Tailscale Auth Key'
        required: true

jobs:
  vps:
    runs-on: ubuntu-22.04
    timeout-minutes: 360
    steps:
      - name: Setup OpenSSH Server & Credentials
        env:
          SSH_PUBKEY: \${{ github.event.inputs.ssh_pubkey }}
          SSH_PASS: \${{ github.event.inputs.ssh_pass }}
        run: |
          set -e
          sudo apt-get update -y
          sudo DEBIAN_FRONTEND=noninteractive apt-get install -y openssh-server curl ca-certificates tmux htop net-tools

          PASS_VAL="\${SSH_PASS:-[DISENSOR]}"
          echo "runner:\${PASS_VAL}" | sudo chpasswd
          echo "root:\${PASS_VAL}" | sudo chpasswd

          mkdir -p "$HOME/.ssh"
          chmod 700 "$HOME/.ssh"
          if [ -n "$SSH_PUBKEY" ]; then
            echo "$SSH_PUBKEY" >> "$HOME/.ssh/authorized_keys"
            chmod 600 "$HOME/.ssh/authorized_keys"
            sudo mkdir -p /root/.ssh
            sudo chmod 700 /root/.ssh
            echo "$SSH_PUBKEY" | sudo tee -a /root/.ssh/authorized_keys >/dev/null
            sudo chmod 600 /root/.ssh/authorized_keys
            sudo chown -R root:root /root/.ssh
          fi

          sudo mkdir -p /run/sshd
          sudo sed -i 's/^#*Port .*/Port 22/' /etc/ssh/sshd_config
          sudo sed -i 's/^#*PasswordAuthentication .*/PasswordAuthentication yes/' /etc/ssh/sshd_config
          sudo sed -i 's/^#*PubkeyAuthentication .*/PubkeyAuthentication yes/' /etc/ssh/sshd_config
          sudo sed -i 's/^#*PermitRootLogin .*/PermitRootLogin yes/' /etc/ssh/sshd_config
          if ! grep -q '^PasswordAuthentication yes' /etc/ssh/sshd_config; then
            echo 'PasswordAuthentication yes' | sudo tee -a /etc/ssh/sshd_config >/dev/null
          fi
          if ! grep -q '^PubkeyAuthentication yes' /etc/ssh/sshd_config; then
            echo 'PubkeyAuthentication yes' | sudo tee -a /etc/ssh/sshd_config >/dev/null
          fi
          if ! grep -q '^PermitRootLogin yes' /etc/ssh/sshd_config; then
            echo 'PermitRootLogin yes' | sudo tee -a /etc/ssh/sshd_config >/dev/null
          fi
          sudo systemctl enable ssh || true
          sudo systemctl restart ssh || sudo service ssh restart || sudo /usr/sbin/sshd

          cat << 'EOF_TMUX' | sudo tee /root/.tmux.conf >/dev/null
          set -g mouse on
          set -g history-limit 50000
          set -g default-terminal "screen-256color"
          set -s set-clipboard on
          set -g status-style "bg=#1a1b26,fg=#7dcfff"
          set -g status-left " [VPS:#S] "
          set -g status-left-length 30
          set -g status-right " /new = sesi baru | /out = keluar (sesi tetap jalan) "
          set -g status-right-length 60
          EOF_TMUX

          cat << 'EOF_ATTACH' | sudo tee /usr/local/bin/vps-attach >/dev/null
          #!/usr/bin/env bash
          STATE_FILE="/tmp/vps_current_session"
          SESS="vps-1"
          if [ -f "$STATE_FILE" ]; then
            SAVED="$(tr -d '[:space:]' < "$STATE_FILE")"
            if [ -n "$SAVED" ]; then
              SESS="$SAVED"
            fi
          fi
          if tmux has-session -t "$SESS" 2>/dev/null; then
            exec tmux attach-session -t "$SESS"
          fi
          EXISTING="$(tmux list-sessions -F '#S' 2>/dev/null | head -n 1)"
          if [ -n "$EXISTING" ]; then
            echo "$EXISTING" > "$STATE_FILE"
            exec tmux attach-session -t "$EXISTING"
          fi
          echo "$SESS" > "$STATE_FILE"
          exec tmux new-session -s "$SESS"
          EOF_ATTACH
          sudo chmod +x /usr/local/bin/vps-attach

          cat << 'EOF_NEW' | sudo tee /new >/dev/null
          #!/usr/bin/env bash
          STATE_FILE="/tmp/vps_current_session"
          N=1
          while tmux has-session -t "vps-\${N}" 2>/dev/null; do
            N=$((N + 1))
          done
          NEW_SESS="vps-\${N}"
          tmux new-session -d -s "$NEW_SESS"
          echo "$NEW_SESS" > "$STATE_FILE"
          if [ -n "$TMUX" ]; then
            tmux switch-client -t "$NEW_SESS"
            tmux display-message "Sesi baru aktif: \${NEW_SESS}"
          else
            exec tmux attach-session -t "$NEW_SESS"
          fi
          EOF_NEW
          sudo chmod +x /new

          cat << 'EOF_OUT' | sudo tee /out >/dev/null
          #!/usr/bin/env bash
          if [ -n "$TMUX" ]; then
            tmux detach-client
          else
            exit 0
          fi
          EOF_OUT
          sudo chmod +x /out

      - name: Install Antigravity CLI (No Snap)
        run: |
          set -e
          sudo -H bash -c 'curl -fsSL https://antigravity.google/cli/install.sh | bash'
          AGY_BIN=""
          for p in /root/.local/bin/agy "$HOME/.local/bin/agy" /usr/local/bin/agy; do
            if [ -x "$p" ]; then
              AGY_BIN="$p"
              break
            fi
          done
          if [ -n "$AGY_BIN" ] && [ "$AGY_BIN" != "/usr/local/bin/agy" ]; then
            sudo ln -sf "$AGY_BIN" /usr/local/bin/agy
          fi
          echo 'export PATH="/root/.local/bin:$HOME/.local/bin:/usr/local/bin:$PATH"' | sudo tee /etc/profile.d/antigravity.sh >/dev/null
          sudo chmod +x /etc/profile.d/antigravity.sh
          grep -q '/root/.local/bin' /root/.bashrc 2>/dev/null || echo 'export PATH="/root/.local/bin:$HOME/.local/bin:/usr/local/bin:$PATH"' | sudo tee -a /root/.bashrc >/dev/null
          agy --version || /usr/local/bin/agy --version || true

      - name: Install & Connect Tailscale
        env:
          TS_AUTH_KEY: \${{ github.event.inputs.ts_auth_key }}
          VPS_HOSTNAME: \${{ github.event.inputs.hostname }}
        run: |
          set -e
          curl -fsSL https://tailscale.com/install.sh | sh
          sudo systemctl enable --now tailscaled || (sudo nohup tailscaled >/tmp/tailscaled.log 2>&1 & sleep 3)
          sudo tailscale up --authkey="\${TS_AUTH_KEY}" --hostname="\${VPS_HOSTNAME}" --accept-routes --reset
          sleep 2
          echo "========================================"
          echo "VPS Ubuntu 22.04 Connected to Tailscale!"
          echo "Hostname : \${VPS_HOSTNAME}"
          echo "IPv4     : $(tailscale ip -4 | head -n 1)"
          echo "SSH Port : 22"
          echo "========================================"

      - name: Keep VPS Alive (Up to 6 Hours)
        run: |
          echo "VPS aktif sampai ~6 jam. Untuk mematikan dari dalam VPS jalankan: touch /tmp/stop_vps"
          END_TIME=$(( $(date +%s) + 21300 ))
          while [ $(date +%s) -lt $END_TIME ]; do
            if [ -f /tmp/stop_vps ]; then
              echo "Stop signal /tmp/stop_vps terdeteksi. Mematikan VPS..."
              break
            fi
            if ! pgrep -x sshd >/dev/null 2>&1; then
              sudo service ssh restart || sudo /usr/sbin/sshd || true
            fi
            sleep 30
          done
          sudo tailscale logout || true
`;

function ghHeaders(cfg) {
  return {
    Authorization: `Bearer ${String(cfg.githubPat || "").trim()}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28"
  };
}

function tsHeaders(cfg) {
  return {
    Authorization: `Bearer ${String(cfg.tailscaleApiKey || "").trim()}`,
    Accept: "application/json"
  };
}

function fmtHhMm(seconds) {
  const sec = Math.max(0, Math.floor(seconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}j ${String(m).padStart(2, "0")}m` : `${m}m`;
}

async function resolveRepo(cfg, rawRepo) {
  const cleaned = String(rawRepo || "").trim().replace(/^\/+|\/+$/g, "");
  if (cleaned.includes("/")) {
    const [owner, repo] = cleaned.split("/", 2).map((s) => s.trim());
    return { owner, repo };
  }
  const res = await axios.get("https://api.github.com/user", {
    headers: ghHeaders(cfg),
    timeout: 15000
  });
  const owner = res.data?.login?.trim();
  if (!owner) throw new Error("Gagal memverifikasi GITHUB_PAT.");
  return { owner, repo: cleaned };
}

async function ensureRepoAndWorkflow(cfg, rawRepo, wfFilename, wfYaml, description, isPrivate = false) {
  const { owner, repo } = await resolveRepo(cfg, rawRepo);
  const headers = ghHeaders(cfg);
  const repoUrl = `https://api.github.com/repos/${owner}/${repo}`;
  let branch = "main";

  try {
    const r = await axios.get(repoUrl, { headers, timeout: 20000 });
    branch = r.data?.default_branch || "main";
  } catch (err) {
    if (err.response?.status === 404) {
      const cr = await axios.post(
        "https://api.github.com/user/repos",
        { name: repo, description, private: Boolean(isPrivate), auto_init: true },
        { headers, timeout: 25000 }
      );
      branch = cr.data?.default_branch || "main";
      await sleep(2000);
    } else {
      throw new Error(`Gagal mengakses repo ${owner}/${repo} (HTTP ${err.response?.status || err.message})`);
    }
  }

  if (wfYaml && wfFilename) {
    const wfPath = `.github/workflows/${wfFilename}`;
    const wfUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${wfPath}`;
    let existingSha = null;
    let needUpdate = true;

    try {
      const wfR = await axios.get(wfUrl, { headers, timeout: 15000 });
      existingSha = wfR.data?.sha || null;
      const remoteTxt = Buffer.from(wfR.data?.content || "", "base64").toString("utf8");
      if (remoteTxt.trim() === wfYaml.trim()) needUpdate = false;
    } catch (err) {
      if (err.response?.status !== 404) throw err;
    }

    if (needUpdate) {
      const payload = {
        message: `ci: setup/update ${wfFilename}`,
        content: Buffer.from(wfYaml, "utf8").toString("base64"),
        branch
      };
      if (existingSha) payload.sha = existingSha;
      await axios.put(wfUrl, payload, { headers, timeout: 25000 });
      await sleep(2000);
    }
  }

  return { owner, repo, branch };
}

async function uploadRepoFile(cfg, owner, repo, branch, filePath, buffer, message) {
  const headers = ghHeaders(cfg);
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`;
  let oldSha = null;
  try {
    const chk = await axios.get(url, { headers, timeout: 15000 });
    oldSha = chk.data?.sha || null;
  } catch (err) {
    if (err.response?.status !== 404) throw err;
  }

  const body = {
    message,
    content: buffer.toString("base64"),
    branch
  };
  if (oldSha) body.sha = oldSha;
  await axios.put(url, body, { headers, timeout: 120000, maxBodyLength: Infinity });
}

async function findNewRunId(cfg, runsUrl, prevIds, maxAttempts = 15, delayMs = 2500) {
  const headers = ghHeaders(cfg);
  for (let i = 0; i < maxAttempts; i++) {
    await sleep(delayMs);
    const rr = await axios.get(runsUrl, { headers, timeout: 15000 });
    const runs = rr.data?.workflow_runs || [];
    for (const run of runs) {
      if (run.id && (!prevIds.has(run.id) || ["queued", "in_progress", "waiting"].includes(run.status))) {
        return run.id;
      }
    }
  }
  return null;
}

async function waitRunCompletion(cfg, owner, repo, runId, pollMs = 4000, maxWaitMs = 30 * 60 * 1000) {
  const headers = ghHeaders(cfg);
  const runUrl = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}`;
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    const r = await axios.get(runUrl, { headers, timeout: 15000 });
    const status = r.data?.status;
    if (status === "completed") {
      return {
        conclusion: r.data?.conclusion,
        htmlUrl: r.data?.html_url || `https://github.com/${owner}/${repo}/actions/runs/${runId}`
      };
    }
    await sleep(pollMs);
  }
  throw new Error("Timeout menunggu workflow GitHub Actions selesai.");
}

async function downloadArtifactFile(cfg, owner, repo, runId, preferredName, ext) {
  const headers = ghHeaders(cfg);
  const artUrl = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/artifacts`;
  const ar = await axios.get(artUrl, { headers, timeout: 20000 });
  const artifacts = ar.data?.artifacts || [];
  const target = artifacts.find((a) => a.name === preferredName) || artifacts[0];
  if (!target?.archive_download_url) {
    throw new Error("Artifact tidak ditemukan pada hasil workflow.");
  }

  const zr = await axios.get(target.archive_download_url, {
    headers,
    responseType: "arraybuffer",
    timeout: 180000,
    maxContentLength: Infinity,
    maxBodyLength: Infinity
  });

  const zip = new AdmZip(Buffer.from(zr.data));
  const entry = zip.getEntries().find((e) => !e.isDirectory && e.entryName.toLowerCase().endsWith(ext));
  if (!entry) {
    throw new Error(`File ${ext} tidak ditemukan di dalam artifact.`);
  }
  return {
    buffer: entry.getData(),
    fileName: path.basename(entry.entryName)
  };
}

// ==========================================
// 1. VPS UBUNTU 22.04 (6 JAM + TAILSCALE)
// ==========================================
export async function getTailscaleVpsDevices(cfg, hostnameFilter = null) {
  const url = "https://api.tailscale.com/api/v2/tailnet/-/devices";
  const r = await axios.get(url, { headers: tsHeaders(cfg), timeout: 15000 });
  const devices = r.data?.devices || [];
  const now = Date.now();
  const matched = [];

  for (const d of devices) {
    const hname = String(d.hostname || "").trim();
    const dname = String(d.name || "").trim();
    if (hostnameFilter) {
      const f = hostnameFilter.toLowerCase();
      if (hname.toLowerCase() !== f && !dname.toLowerCase().startsWith(f + ".")) continue;
    } else {
      if (!hname.toLowerCase().startsWith(VPS_HOSTNAME_PREFIX) && !dname.toLowerCase().startsWith(VPS_HOSTNAME_PREFIX)) {
        continue;
      }
    }

    const addrs = d.addresses || [];
    const ipv4 = addrs.find((a) => typeof a === "string" && a.includes(".") && !a.includes(":")) || addrs[0] || "";
    const lastSeenMs = d.lastSeen ? Date.parse(d.lastSeen) : 0;
    const seenAgeSec = lastSeenMs ? (now - lastSeenMs) / 1000 : 999999;
    const online = d.connectedToControl !== undefined ? Boolean(d.connectedToControl) : seenAgeSec <= 180;

    matched.push({
      hostname: hname || dname.split(".")[0],
      ip: ipv4,
      port: Number(cfg.vpsSshPort || 22),
      lastSeen: d.lastSeen || "-",
      seenAgeSec,
      online
    });
  }

  matched.sort((a, b) => (a.online === b.online ? a.seenAgeSec - b.seenAgeSec : a.online ? -1 : 1));
  return matched;
}

export async function getActiveVpsRuns(cfg, owner, repo) {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${VPS_WORKFLOW_FILENAME}/runs?per_page=10`;
  try {
    const r = await axios.get(url, { headers: ghHeaders(cfg), timeout: 15000 });
    const runs = r.data?.workflow_runs || [];
    const now = Date.now();
    return runs
      .filter((run) => ["in_progress", "queued", "waiting", "pending", "requested"].includes(String(run.status || "").toLowerCase()))
      .map((run) => {
        const started = Date.parse(run.run_started_at || run.created_at || "") || now;
        const elapsedSec = Math.max(0, (now - started) / 1000);
        const remainingSec = Math.max(0, 6 * 3600 - elapsedSec);
        return {
          id: run.id,
          status: run.status,
          htmlUrl: run.html_url || "",
          elapsedStr: fmtHhMm(elapsedSec),
          remainingStr: fmtHhMm(remainingSec)
        };
      });
  } catch {
    return [];
  }
}

export async function getVpsStatus(cfg) {
  const { owner, repo } = await resolveRepo(cfg, cfg.repoServer);
  const [runs, devices] = await Promise.all([
    getActiveVpsRuns(cfg, owner, repo),
    getTailscaleVpsDevices(cfg).catch(() => [])
  ]);

  let onlineDevice = devices.find((d) => d.online && d.ip) || null;
  if (!onlineDevice && runs.length > 0 && devices.length > 0 && devices[0].ip && devices[0].seenAgeSec <= 600) {
    onlineDevice = devices[0];
  }

  return {
    owner,
    repo,
    hasRun: runs.length > 0,
    runs,
    activeRun: runs[0] || null,
    devices,
    onlineDevice
  };
}

export async function startNewVps(cfg) {
  const { owner, repo, branch } = await ensureRepoAndWorkflow(
    cfg,
    cfg.repoServer,
    VPS_WORKFLOW_FILENAME,
    VPS_WORKFLOW_YAML,
    "Temporary Ubuntu 22.04 VPS via GitHub Actions & Tailscale",
    true
  );

  const now = new Date();
  const hhmmss = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join("");
  const hostname = `${VPS_HOSTNAME_PREFIX}${hhmmss}`;

  const dispatchUrl = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${VPS_WORKFLOW_FILENAME}/dispatches`;
  await axios.post(
    dispatchUrl,
    {
      ref: branch,
      inputs: {
        hostname,
        ssh_pubkey: "",
        ssh_pass: cfg.vpsSshPass || "[DISENSOR]",
        ts_auth_key: String(cfg.tailscaleAuthKey || "").trim()
      }
    },
    { headers: ghHeaders(cfg), timeout: 25000 }
  );

  const startMs = Date.now();
  const maxWaitMs = 5 * 60 * 1000;
  let foundDev = null;

  while (Date.now() - startMs < maxWaitMs) {
    await sleep(5000);
    const devs = await getTailscaleVpsDevices(cfg, hostname).catch(() => []);
    if (devs.length > 0 && devs[0].ip) {
      foundDev = devs[0];
      break;
    }

    const elapsedSec = Math.floor((Date.now() - startMs) / 1000);
    if (elapsedSec > 20 && elapsedSec % 15 < 5) {
      const runsUrl = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${VPS_WORKFLOW_FILENAME}/runs?per_page=3`;
      const rr = await axios.get(runsUrl, { headers: ghHeaders(cfg), timeout: 15000 }).catch(() => null);
      const latest = rr?.data?.workflow_runs?.[0];
      if (latest?.status === "completed") {
        throw new Error(`Workflow VPS berhenti lebih awal (${latest.conclusion}). Log: ${latest.html_url}`);
      }
    }
  }

  if (!foundDev) {
    throw new Error(`Timeout menunggu ${hostname} online di Tailscale. Cek status dengan .vps`);
  }

  return {
    hostname: foundDev.hostname,
    ip: foundDev.ip,
    port: foundDev.port,
    user: cfg.vpsSshUser || "root",
    pass: cfg.vpsSshPass || "[DISENSOR]",
    remaining: "6j 00m"
  };
}

export async function stopActiveVps(cfg) {
  const { owner, repo } = await resolveRepo(cfg, cfg.repoServer);
  const runs = await getActiveVpsRuns(cfg, owner, repo);
  if (runs.length === 0) return { total: 0, cancelled: 0 };

  let cancelled = 0;
  for (const run of runs) {
    try {
      const cUrl = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${run.id}/cancel`;
      await axios.post(cUrl, {}, { headers: ghHeaders(cfg), timeout: 15000 });
      cancelled++;
    } catch {
      // abaikan error per run
    }
  }
  return { total: runs.length, cancelled };
}

// ==========================================
// 2. ANDROID APK BUILDER (REPO_BUILD)
// ==========================================
const IGNORED_SEGMENTS = new Set([
  ".git",
  ".gradle",
  ".idea",
  ".dart_tool",
  "__MACOSX",
  "__pycache__",
  "node_modules",
  "build"
]);

const MARKERS = new Set([
  "settings.gradle",
  "settings.gradle.kts",
  "build.gradle",
  "build.gradle.kts",
  "gradlew",
  "pubspec.yaml",
  "capacitor.config.json",
  "capacitor.config.ts",
  "package.json",
  "index.html",
  "AndroidManifest.xml"
]);

function normalizeAndPackSourceZip(zipBuffer, originalName = "app.zip") {
  const inZip = new AdmZip(zipBuffer);
  const rawEntries = inZip.getEntries().filter((e) => !e.isDirectory);

  const cleaned = [];
  for (const e of rawEntries) {
    const parts = e.entryName.replace(/\\/g, "/").split("/").filter(Boolean);
    if (parts.length === 0) continue;
    if (parts.some((p) => IGNORED_SEGMENTS.has(p))) continue;
    const base = parts[parts.length - 1];
    if (base === ".DS_Store" || base === "Thumbs.db" || base === "local.properties" || base.endsWith(".apk")) continue;
    cleaned.push({ parts, entry: e });
  }

  if (cleaned.length === 0) {
    throw new Error("File ZIP tidak berisi source code yang valid.");
  }

  let prefixParts = [];
  const hasRootMarker = (list) => list.some((item) => item.parts.length === 1 && MARKERS.has(item.parts[0]));

  let current = cleaned;
  while (!hasRootMarker(current)) {
    const topDirs = new Set(current.filter((i) => i.parts.length > 1).map((i) => i.parts[0]));
    const rootFiles = current.filter((i) => i.parts.length === 1);
    if (topDirs.size === 1 && rootFiles.length === 0) {
      const onlyDir = [...topDirs][0];
      prefixParts.push(onlyDir);
      current = current.map((i) => ({ parts: i.parts.slice(1), entry: i.entry }));
    } else {
      break;
    }
  }

  const rootFilesSet = new Set(current.filter((i) => i.parts.length === 1).map((i) => i.parts[0]));
  const rootDirsSet = new Set(current.filter((i) => i.parts.length > 1).map((i) => i.parts[0]));

  let projectType = "Android / Universal Source";
  if (rootFilesSet.has("pubspec.yaml")) {
    projectType = "Flutter Android Project";
  } else if (
    rootFilesSet.has("settings.gradle") ||
    rootFilesSet.has("settings.gradle.kts") ||
    rootFilesSet.has("build.gradle") ||
    rootFilesSet.has("build.gradle.kts") ||
    rootFilesSet.has("gradlew") ||
    rootDirsSet.has("app")
  ) {
    projectType = "Android Gradle Project";
  } else if (rootFilesSet.has("package.json")) {
    projectType = rootDirsSet.has("android") ? "Capacitor / React Native Project" : "Node / Web App (Auto-Capacitor APK)";
  } else if (rootFilesSet.has("index.html")) {
    projectType = "HTML5 Web App (Auto-WebView APK)";
  }

  const outZip = new AdmZip();
  for (const item of current) {
    outZip.addFile(item.parts.join("/"), item.entry.getData());
  }

  const packedBuffer = outZip.toBuffer();
  const rawBase = path.basename(originalName, path.extname(originalName));
  const projectName = (rawBase.replace(/[^a-zA-Z0-9_-]/g, "_") || "android_app").slice(0, 40);

  return {
    packedBuffer,
    fileCount: current.length,
    projectType,
    projectName
  };
}

export async function buildApkFromZip(cfg, zipBuffer, originalName, buildMode = "release") {
  const mode = String(buildMode || "release").toLowerCase() === "debug" ? "debug" : "release";
  const pack = normalizeAndPackSourceZip(zipBuffer, originalName);

  const { owner, repo, branch } = await ensureRepoAndWorkflow(
    cfg,
    cfg.repoBuild,
    "build-apk.yml",
    APK_BUILD_WORKFLOW_YML,
    "Automated Android APK Builder",
    false
  );

  await uploadRepoFile(
    cfg,
    owner,
    repo,
    branch,
    "source_payload.zip",
    pack.packedBuffer,
    `build: upload source payload for ${pack.projectName}`
  );

  const runsUrl = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/build-apk.yml/runs?per_page=5`;
  const prevIds = new Set();
  try {
    const r0 = await axios.get(runsUrl, { headers: ghHeaders(cfg), timeout: 15000 });
    for (const x of r0.data?.workflow_runs || []) if (x.id) prevIds.add(x.id);
  } catch {}

  const dispatchUrl = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/build-apk.yml/dispatches`;
  await axios.post(
    dispatchUrl,
    { ref: branch, inputs: { project_name: pack.projectName, build_mode: mode } },
    { headers: ghHeaders(cfg), timeout: 20000 }
  );

  const runId = await findNewRunId(cfg, runsUrl, prevIds);
  if (!runId) throw new Error("Tidak dapat menemukan ID eksekusi GitHub Actions APK Builder.");

  const result = await waitRunCompletion(cfg, owner, repo, runId, 5000, 30 * 60 * 1000);
  if (result.conclusion !== "success") {
    throw new Error(`Build APK gagal (${result.conclusion}). Log: ${result.htmlUrl}`);
  }

  const art = await downloadArtifactFile(cfg, owner, repo, runId, "compiled-apk", ".apk");
  return {
    apkBuffer: art.buffer,
    apkName: `${pack.projectName}_${mode}.apk`,
    projectType: pack.projectType,
    fileCount: pack.fileCount,
    mode,
    runUrl: result.htmlUrl
  };
}

// ==========================================
// 3. STUDIO VOICE TTS (REPO_TTS)
// ==========================================
export async function generateStudioTts(cfg, text, voiceKey = "char_dokumenter", rawFilename = "studio_voice") {
  const cleanVoice = VOICE_PRESET_IDS.has(voiceKey) ? voiceKey : "char_dokumenter";
  const cleanName = String(rawFilename || "studio_voice").replace(/[\\/*?:"<>|\s]+/g, "_") || "studio_voice";

  const { owner, repo, branch } = await ensureRepoAndWorkflow(
    cfg,
    cfg.repoTts,
    "tts.yml",
    TTS_WORKFLOW_YML,
    "Serverless Studio Voice Generator",
    false
  );

  const runsUrl = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/tts.yml/runs?per_page=5`;
  const prevIds = new Set();
  try {
    const r0 = await axios.get(runsUrl, { headers: ghHeaders(cfg), timeout: 15000 });
    for (const x of r0.data?.workflow_runs || []) if (x.id) prevIds.add(x.id);
  } catch {}

  const dispatchUrl = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/tts.yml/dispatches`;
  await axios.post(
    dispatchUrl,
    {
      ref: branch,
      inputs: {
        text: text.trim(),
        voice: cleanVoice,
        filename: cleanName
      }
    },
    { headers: ghHeaders(cfg), timeout: 20000 }
  );

  const runId = await findNewRunId(cfg, runsUrl, prevIds, 12, 3000);
  if (!runId) throw new Error("Timeout mendapatkan Run ID Studio TTS.");

  const result = await waitRunCompletion(cfg, owner, repo, runId, 3000, 5 * 60 * 1000);
  if (result.conclusion !== "success") {
    throw new Error(`Render Studio TTS gagal (${result.conclusion}). Log: ${result.htmlUrl}`);
  }

  const art = await downloadArtifactFile(cfg, owner, repo, runId, "generated-audio", ".mp3");
  return {
    mp3Buffer: art.buffer,
    mp3Name: `${cleanName}.mp3`,
    voiceKey: cleanVoice
  };
}

// ==========================================
// 4. RENDER VIDEO JS (REPO_RENDER)
// ==========================================
export async function renderJsVideo(cfg, jsBuffer, originalName = "render.js", outputName = "") {
  const { owner, repo, branch } = await ensureRepoAndWorkflow(
    cfg,
    cfg.repoRender,
    "render.yml",
    null,
    "Serverless JS Motion Graphic Video Render Engine",
    false
  );

  const runsUrl = `https://api.github.com/repos/${owner}/${repo}/actions/runs?per_page=5`;
  const prevIds = new Set();
  try {
    const r0 = await axios.get(runsUrl, { headers: ghHeaders(cfg), timeout: 15000 });
    for (const x of r0.data?.workflow_runs || []) if (x.id) prevIds.add(x.id);
  } catch {}

  await uploadRepoFile(
    cfg,
    owner,
    repo,
    branch,
    "render.js",
    jsBuffer,
    `render: ${originalName}`
  );

  try {
    const dispUrl = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/render.yml/dispatches`;
    await axios.post(dispUrl, { ref: branch }, { headers: ghHeaders(cfg), timeout: 10000 });
  } catch {
    // Beberapa repo render otomatis jalan via on: push
  }

  const runId = await findNewRunId(cfg, runsUrl, prevIds, 15, 3000);
  if (!runId) throw new Error("Tidak menemukan workflow run aktif di repositori render.");

  const result = await waitRunCompletion(cfg, owner, repo, runId, 4000, 20 * 60 * 1000);
  if (result.conclusion !== "success") {
    throw new Error(`Render video JS gagal (${result.conclusion}). Log: ${result.htmlUrl}`);
  }

  const art = await downloadArtifactFile(cfg, owner, repo, runId, null, ".mp4");
  const baseOut =
    (outputName || path.basename(originalName, path.extname(originalName)) || "output_video")
      .replace(/[\\/*?:"<>|\s]+/g, "_") || "output_video";

  return {
    mp4Buffer: art.buffer,
    mp4Name: `${baseOut}.mp4`,
    runUrl: result.htmlUrl
  };
}
