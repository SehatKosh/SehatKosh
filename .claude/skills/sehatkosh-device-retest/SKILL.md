---
name: sehatkosh-device-retest
description: Retest SehatKosh mobile fixes on the Pixel 6a over adb (screenshots, uiautomator, logcat) with the round-2 checklist.
---

# SehatKosh on-device retest

## Setup
- adb: `A="/mnt/c/Users/ahsan/AppData/Local/Android/Sdk/platform-tools/adb.exe -s 19301FDEE003AS"`
- Package `com.sehatkosh.app`, screen 1080x2400. Evidence dir `/tmp/e2e2/`.
- Release APK: `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`
  (build: `cmd.exe /c "cd /d D:\Projects\SehatKosh\apps\mobile\android && gradlew.bat assembleRelease"`; install: `$A install -r <apk>`). Don't bump the version.
- Windows node for tsc/tests: `/mnt/c/Users/ahsan/AppData/Local/Programs/node/node-v22.23.5-win-x64/node.exe`
  - typecheck: `cd apps/mobile && $N node_modules/typescript/bin/tsc --noEmit -p .`
  - tests: transpile with `C:\Users\ahsan\AppData\Local\Temp\ocrtest\build.js` (stubs aviClient), then `$N --test out/__tests__/ocrStructurer.test.js` (run from that dir; Windows node needs a Windows-visible cwd)
- Sample prescription: `/sdcard/Pictures/rx_sample.jpg` (Google Photos: "Photo taken on Dec 7, 2026 3:41 PM").
- Servers: Avi `172.17.170.87:10000`, Scribe `:10001`, Records `:8000`. Probe: `$A shell "nc -z -w 3 172.17.170.87 10000 && echo OPEN"` (no `-v`, no curl on the device).

## Helpers
- Screenshot: `$A exec-out screencap -p > /tmp/e2e2/x.png`
- UI tree: `$A shell uiautomator dump /sdcard/ui.xml && $A exec-out cat /sdcard/ui.xml > /tmp/e2e2/ui.xml`.
  Check it printed "dumped": on "could not get idle state" (chat screen) the old file stays. Fix: set
  `settings put global {animator_duration_scale,transition_animation_scale,window_animation_scale} 0`,
  restart the app, and restore to 1.0 afterwards.
- Tap by text: parse `bounds` from ui.xml and `input tap cx cy`. Match buttons exactly
  (Alert buttons are UPPERCASE: CANCEL/REMOVE/LOG OUT; titles can contain the same word, e.g. "Allow").
  Text containing `"` is stored single-quoted in the XML.
- Keyboard: `dumpsys input_method | grep -A1 curEditorInfo` shows inputType (0x2 = number, 0x10 = URI, 0x80000 = no suggestions).
  `input text` bypasses Gboard autocorrect; to test autocorrect, tap the real keys from a screenshot.
- Logcat: `$A logcat -c; $A logcat -v time > /tmp/e2e2/logcat_full.txt &`; grep `ReactNativeJS`, `[ocrStructurer]`, ` E/`.
  Stop it with `kill <pid>`, not `pkill -f` (that matches its own shell).
- Nav: FAB `+` at (540,2265); tabs at y=2290: Activity 108, Assistant 324, Records 756, Settings 972.
  Server Connection and Log Out sit at the bottom of Settings (scroll down).

## Checklist (round 2)
1. I-1/I-2: + → Doctor Visit → doctor name → Next → Gallery → rx_sample → Done. Expect `[ocrStructurer] … ok in N ms`
   (<90 s), 3 meds with frequencies, Lab HbA1c 6.1 %. Back out without saving.
2. I-13: same form, doctor name only → "Save without prescription" → no "General Practice" on the Records card.
3. I-7: offline → Settings row "Unavailable offline"; Doctor Access only "Can't check right now." + Retry.
4. Server Connection: I-9 Records field inputType URI and `/api/v1` stays lowercase via Gboard keys; I-4 tap Test
   with keyboard up → 3 banners on screen; I-10 plain "Can't reach Records server at host:port"; I-15 Reset asks first (cancel).
5. I-6: Download Health Record → DOWNLOAD → SAF picker → Documents (the Download root is blocked) → Use this folder → Allow
   → "Health record saved"; check `/sdcard/Documents/health-record-*.json`.
6. Profile screen: I-3 weight edit + one ✓ tap saves (restore the value); I-5 trash → "Remove allergy?" → CANCEL.
7. I-12: Assistant tab; dump with drawer closed/open/closed: "Chats"/"Delete" nodes 0/1/0.
8. I-11: ask "Is Ibuprofen safe with my Penicillin allergy?" (profile has Sulfa) → reply must not substitute Sulfa,
   and should say Penicillin isn't on file.
9. I-14: BP card → Log manually → two number-pad inputs; Min/Max show "S/D mmHg".
10. I-8: the owner profile (connected HC) shows HC data; Log Out → another profile → "Grant access", no HC values.
    Never grant new Health Connect permissions without the user's OK (that's the owner's real data).
11. Restore: active profile, animation scales, kill logcat. Note any synthetic data left behind.
