# Android 2026.11.30

The installed app ID is `app.chat.mobile`, with version code `20261130`. The baseline DEX compiled from the recovered source matched the uploaded APK byte for byte (SHA-256 `5adf890c483dfc8c281d3d0a3673400f6530958b159b670a7b439f750566c7d3`). The original Android release certificate signs upgrades. Its SHA-256 fingerprint is `b8e800152855525118f25dab29042cdd3f0216378cef12716a980f7af4139be4`.

MediaProjection now delivers frames at a target cadence of 30 fps. Capture preserves aspect ratio within 1280 × 720 in landscape or 720 × 1280 in portrait. Frames are JPEG-encoded on the capture thread with reusable image and encoding buffers. The bridge limits outstanding frames to keep slow WebViews from accumulating stale images. A recipient’s measured frame rate depends on the source, encoder, network and display. Android may redact protected windows.

Android starts the existing foreground call service for active calls. Backgrounding the activity flushes cookies without calling `web.onPause()` or `pauseTimers()`. Android, System WebView, hardware, battery policies and competing apps can interrupt audio. Test calls, recording permission, rotation and background media on physical devices for each native release.

## Build the APK

The Android folder lives beside `index.html` in the shared source. From the shared source directory, run PowerShell 7 with JDK 17, Android Platform 35 and Build Tools 35.0.0.

```powershell
./android/build.ps1 `
  -JavaHome 'C:/tools/jdk-17' `
  -BuildTools 'C:/tools/android-sdk/build-tools/35.0.0' `
  -AndroidJar 'C:/tools/android-sdk/platforms/android-35/android.jar' `
  -SigningKey 'C:/private/chat-app-release.p12' `
  -SigningPasswordFile 'C:/private/password.txt' `
  -Destination '../release/Chat App.apk'
```

Use `-CompileOnly` in place of the signing arguments and destination for a local native compilation check. The builder stages the APK in a unique temporary directory, verifies the signing identity and ZIP alignment, then copies the verified release to the destination. Shared runtime assets, the Calendar recurrence module and the app icon are included. Add any future runtime directory to the asset list in this script.

Each native release needs a higher Android manifest version code. Publish shared web updates through the existing repository update system. The native Android package is distributed separately to users upgrading their installed Android host. Keep signing material outside the source and release assets.
