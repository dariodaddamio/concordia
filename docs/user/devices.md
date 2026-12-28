# Devices

Use iOS simulators, Android emulators and Android phones beside a chat, and let agents operate them.

Open the right panel and choose **Device**. The first time, Concordia checks the tools and asks whether agents may control devices. Then click and type on the screen. **Tools** has dark mode, location and more. Closing the tab leaves the device on.

## What the computer needs

Devices run on the computer of the environment, or on [another one](#use-devices-of-another-computer).

| Device           | Needs                                                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| iOS simulator    | macOS with Xcode                                                                                                                         |
| Android emulator | Android SDK Platform-Tools, Emulator and Command-line Tools, a virtual device from Android Studio, and `ffmpeg` with `libx264` on `PATH` |
| Android phone    | SDK Platform-Tools, and **USB debugging** on the phone. Over Wi-Fi, use `adb pair` and then `adb connect`.                               |

Set `ANDROID_HOME` if the SDK is in an unusual place, and restart the server after you install tools. Live video needs HTTPS or `localhost`.

## Settings

These are in **Settings → Extras → Devices**:

| Setting                    | What it does                                                                      |
| -------------------------- | --------------------------------------------------------------------------------- |
| **Use devices**            | Turns everything on or off, with its helper programs                              |
| **Agents can use devices** | From the next session of an agent on. The first tap on iOS takes about 2 minutes. |

## Use devices of another computer

1. Choose **Settings → Extras → Devices → Add source → Machine over SSH** and enter `user@host`. It has to work without a password.
2. Run **Test connection**. The computer needs macOS or Linux, Node.js 22.12, npm and the tools above.

A simulator there cannot reach `localhost` on your computer unless you forward the port.

## Simlock pools (alpha)

A [Simlock](https://incubator.callstack.com/simlock/) pool lends devices. It needs Simlock 0.9.0 with `capabilities.stream.enabled` and `capabilities.input.enabled`.

1. Turn on **Settings → Advanced → Labs → Simlock device hosts (alpha)**.
2. Create a token with `simlock --gateway token create --role agent`, one for each Concordia server. Treat it like a password.
3. Choose **Add source → Simlock pool** and enter the token and the HTTPS address.
4. When you are done, choose **Return device to the pool**.

Simulators and emulators are wiped then. A real phone keeps its settings, files and accounts. Only agents can operate an iPhone.
