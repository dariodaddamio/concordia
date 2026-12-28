# Download size

What makes the installers large, and what was tried and left alone. Measured on 25 December 2026 for x64.

|                   | Download before | Download now | Installed before | Installed now |
| ----------------- | --------------- | ------------ | ---------------- | ------------- |
| Windows installer | 234.4 MB        | 186.9 MB     | 772.8 MB         | 671.9 MB      |
| `.deb`            | 222.0 MB        | 185.5 MB     | 707.1 MB         | 657.2 MB      |
| AppImage          | 262.5 MB        | 249.8 MB     | not installed    | not installed |

## The largest parts

From the Linux app before the changes. "Packed" is each part compressed alone with `xz -6`, so the parts do not add up exactly to a download.

| Part                                                       | On disk  | Packed  | Now                                      |
| ---------------------------------------------------------- | -------- | ------- | ---------------------------------------- |
| Electron's program                                         | 230.4 MB | 68.0 MB | the same                                 |
| Electron's other files, only English for its own menus     | 58.5 MB  | 21.0 MB | the same                                 |
| Fonts for Office files                                     | 31.4 MB  | 31.4 MB | the same                                 |
| Engines for Office files                                   | 55.0 MB  | 11.8 MB | the same                                 |
| Web app without those two                                  | 60.1 MB  | 12.5 MB | the same                                 |
| ONNX Runtime, cleans up dictated text                      | 48.1 MB  | 13.2 MB | 36.5 MB on disk less on Windows          |
| Local speech recognition, 43.7 MB of it for graphics cards | 67.2 MB  | 7.7 MB  | the same                                 |
| Cursor SDK and its helper programs                         | 37.5 MB  | 6.5 MB  | 14.3 MB on disk less                     |
| Server                                                     | 16.0 MB  | 3.4 MB  | the same                                 |
| Desktop code, icons and second copies of helpers           | 14.7 MB  | 4.5 MB  | the copies are gone                      |
| File search                                                | 11.3 MB  | 3.0 MB  | the same                                 |
| Playwright, for the built-in browser                       | 11.7 MB  | 1.7 MB  | the viewers of its command line are gone |
| Prepared start-up code, so that the app starts faster      | 6.4 MB   | 2.0 MB  | the same                                 |
| Patches for the build                                      | 18.3 MB  | 0.8 MB  | gone                                     |

Source maps were left out before, and neither installer holds the Linux command line archive for WSL: nothing passes `--wsl-runtime` to the build.

## Left alone, with the reason

- **Fonts for Chinese, Japanese and Korean Office files, 26.7 MB of the download.** They are the largest thing that few people need. The app promises that no font request leaves the computer, and there is no server of ours to fetch them from. Fetching them on first use needs a decision first.
- **Larger blocks in the AppImage.** Blocks of 256 KB would save 8 MB and of 1 MB 24 MB, but the app then starts 0.25 or 1.7 seconds later.
- **256 MB of memory for unpacking on Windows.** It would save another 2 MB and could fail on a small computer.
- **`differentialPackage` for Windows.** It lets an update fetch only what changed, and makes the installer 22 MB larger. Unpacking takes 5 seconds with it and 7 without, measured under Wine. The app updates itself now, and it stays off: the first download counts for everybody, and a full update of 187 MB comes in the background.
