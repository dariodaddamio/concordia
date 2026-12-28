# What the computer is busy with

See which chats and programs use your processor and memory.

Click the two small bars at the bottom of the sidebar. The left one is the processor, the right one the memory. The list has three groups:

| Group                | What is in it                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------- |
| **Chats**            | What each chat runs, such as tests or a build. **Stop** ends its agent and what it runs. |
| **Concordia itself** | The app and its server                                                                   |
| **Other programs**   | Everything else on the computer. Close these yourself.                                   |

A row without **Stop** says why. The chat and its files stay when you stop it. Concordia reads the list only while it is open.

To hide the bars, turn off **Processor and memory** in **Settings → Look → Sidebar → Navigation entries**.

## Windows file search

Windows reads each new file for the search in the Start menu, and agents write many files. Click **Keep your projects out of it** in the list, or turn on **Settings → Projects & code → Keep out of Windows file search**. The Start menu then no longer finds files in your projects.

## Windows antivirus

Microsoft Defender scans the files that agents write. **Settings → Projects & code → Windows antivirus and computer load** shows whether it is on.

| Way                                                                                       | What it means                                                            |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Put projects on a [Dev Drive](https://learn.microsoft.com/windows/dev-drive) (Windows 11) | Files are still scanned, but later, so work waits less                   |
| Leave folders out of the scans                                                            | A harmful package in them goes unnoticed. Choose only folders you trust. |

To leave folders out, tick them on that page and choose **Leave the ticked folders out**. Windows asks you to confirm. **Scan these folders again** takes it back. This is not offered for whole drives, system folders and Concordia's database, or when an organization manages Defender. Agents cannot change it.
