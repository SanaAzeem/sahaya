# Sahaya

**Help, without touching your phone.**

Sahaya is a hands-free SOS app for Android. It listens for a scream on the phone itself, or waits for 3 quick volume-down presses. It then alerts a trusted contact on Telegram with a map link, keeps sharing the live location, and sends a short sound clip. If nobody responds, it escalates to a second contact.

Built by team **ARISE** for the Next Gen Buildathon, Chapter 2.

> **Prototype notice.** Sahaya has not been tested enough to be relied on in a real emergency. Always call **112** (emergency) or **181** (women's helpline) if you can.

## What it does

**Two ways to raise an alert, with the screen locked or the app swiped away**

1. **Scream detection.** An on-device sound model (YAMNet, TensorFlow Lite) scores the microphone input twice a second. Only the "Screaming" sound counts, and quiet sounds are ignored.
   - A score of 13% or more starts a 4-second countdown with a CANCEL button, so false alarms can be stopped.
   - A score of 60% or more alerts immediately.
2. **Manual trigger.** Pressing volume-down 3 times quickly starts the same countdown (labelled "MANUAL ALERT") and vibrates to confirm. This is for places where a scream would not be heard, such as a loud concert.

**After an alert**

- Contact 1 receives a Telegram message with the reason, time and a Google Maps link, plus an **I'm on my way** button.
- The live location is updated every 30 seconds for up to 30 minutes, by editing one message so the chat is not flooded.
- About 10 seconds of sound is recorded and sent to Contact 1 as an audio message.
- If nobody presses **I'm on my way** within 2 minutes, Contact 2 receives an escalation message with the last known location and the clip.
- A 15-second cooldown stops repeated triggers right after an alert or a cancel.
- The app also has **Call 112** and **Call 181** buttons.

## How it works

```
Android app (Kotlin)  ->  Node.js server on Render  ->  Telegram Bot API
 - listens for screams      - holds the bot token         - Contact 1
 - volume-button trigger    - sends alerts and updates    - Contact 2 (escalation)
 - sends reason, location   - runs the 2-minute timer
```

- Sound analysis happens **on the phone**. Audio is not streamed anywhere while Sahaya is just listening.
- The Telegram token stays on the server. The app only sends the reason and the location.
- A web version of the app is in `public/`. It was the first prototype.

## Privacy

- Continuous listening stays on the phone.
- Audio leaves the phone **only after an alert**, as one clip of about 10 seconds.
- Each alert gets a secret key from the server. Only the phone that raised the alert can attach a clip, and only one clip per alert is accepted.
- The server keeps the clip in memory for 30 minutes and never writes it to disk. The phone deletes its copy after uploading.
- Location is sent only after an alert.

## Repository layout

| Path | What it is |
|---|---|
| `app/` | Android app (Kotlin). Source is in `app/src/main/java/com/arise/sahaya` |
| `app/src/main/assets/yamnet.tflite` | The sound model |
| `server.js`, `package.json` | The Node.js server (Express) |
| `public/` | The web version of the app |
| `gradle/`, `*.gradle.kts` | Android build files |

Main Android files: `ScreamDetector.kt` (detection), `GuardService.kt` (background service and alert flow), `VolumeTriggerService.kt` (3-press trigger), `AlertSender.kt` (talks to the server), `AudioClipRecorder.kt` (the 10-second clip).

## Run it yourself

### 1. The server

You need Node.js 18 or newer and a Telegram bot from [@BotFather](https://t.me/BotFather).

1. Create a `.env` file next to `server.js` (never commit it):

   ```
   TELEGRAM_TOKEN=your_bot_token
   CHAT_ID=chat_id_of_contact_1
   CHAT_ID_2=chat_id_of_contact_2
   ADMIN_KEY=any_secret_you_choose
   ```

   `CHAT_ID_2` and `ADMIN_KEY` are optional. Each contact must send `/start` to the bot once so it can message them.
2. Run `npm install`, then `node server.js`.
3. To host it, deploy it to a service such as Render and set the same values as environment variables.

### 2. The Android app

1. Open the project root in Android Studio.
2. In `AlertSender.kt`, change `BASE_URL` to the address of your own server.
3. Check that `yamnet.tflite` is in `app/src/main/assets`.
4. Connect a phone with USB debugging on, then press Run. To get an installable file, use **Build > Build APK(s)**.

### 3. Phone setup (needed on every phone)

1. Open Sahaya and allow the **microphone**, **location** and **notification** permissions.
2. Go to **Settings > Accessibility > Installed services**, open **Sahaya volume trigger** and switch it on. On Android 13 and later you may first need to allow "restricted settings" for Sahaya. The switch turns off again when the app is reinstalled.
3. On OnePlus and similar phones, set Sahaya's battery option to **Unrestricted**, or alerts may not be sent while the phone is on battery.
4. Tap **START** until the screen shows **GUARDING**.

## Known limits

- Tested on one phone so far (OnePlus HD1901, Android 12). Other brands handle background apps differently.
- Not tested with concert or crowd audio. Loud music can hide a real scream, and cheering or shouting can cause false countdowns. This is why the cancel step and the manual trigger exist.
- Android does not let apps read the power button, so the manual trigger uses the volume button through an Accessibility service.
- The phone needs mobile data or Wi-Fi to send an alert.
- The free Render server sleeps after inactivity. The app wakes it when guarding starts, but the first request can be slow.
- Contacts are set on the server, not inside the app.
- Debug build only. It has not been released through the Play Store.

## Ideas for later

- Set contacts inside the app.
- Tune the thresholds with concert and crowd recordings.
- Recognise the spoken word "help".
- A store-ready, signed release build.

## Team ARISE

| Name | Contribution |
|---|---|
| **Sana** | Built the initial work on Render |
| **Piyush** | Took the concept to the Android app |
| **Shishir** | Feature design |
| **Mokshith** | Feature design |

## Demo video

[![Sahaya demo video](https://img.youtube.com/vi/9ffkTs5PXz8/hqdefault.jpg)](https://youtu.be/9ffkTs5PXz8)

[Watch the demo on YouTube](https://youtu.be/9ffkTs5PXz8)
