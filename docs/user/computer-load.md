# What the computer is busy with

When many agents run at once, the computer can get slow. The two small bars at the bottom of the sidebar show how busy its processor is, on the left, and how full its memory is, on the right. The bar that runs short turns orange, and red when work starts to suffer.

Click them to see what is going on, or search the command palette for **See what the computer is busy with**. At the top you see how much of the processor and of the memory is in use. When one of them runs short, its line gets a color, and a line below names who uses the most.

Below it, three groups make up those numbers:

- **Chats**: each chat says what it does right now, such as tests, a build or a dev server. **Open** brings you to it. Short-lived helper programs count under the chat that started them.
- **Concordia itself**: the app and its server.
- **Other programs**: everything that Concordia did not start. **Small and short-lived programs** is what is left when all the named ones are counted. Close these programs in the program itself.

While the list is open, the chats keep their place, even when the numbers change.

## What you can stop

**Stop** ends a chat's agent and what the agent still runs. The line below the chat says what stopping costs. The chat and files already written always stay.

Some rows have no **Stop**, and the line says why. A dev server in a terminal ends when you close that terminal in the chat. An agent that several chats share ends when you stop those chats.

## Windows file search

Windows reads new and changed files so that the search box in the Start menu can find them. Agents write many files, so this can keep the computer busy. In the list it is called **Windows file search**.

To spare your computer that work, click **Keep your projects out of it** below that row, or open **Settings → Projects & code** and turn on **Keep out of Windows file search**. You can do this for all projects or for one: choose it under **Applying settings for …**. It covers the project's folder and the worktrees that Concordia makes for it. The Start menu then no longer finds files in there. Search in Concordia works as before.

The line below the setting says what Windows does right now. Turn the setting off, and Windows searches the project again. A folder that you took out in Windows yourself stays out. This works on Windows only.

## Windows antivirus

Microsoft Defender scans files for threats. Installing packages and building code can give it many files to scan. Open **Windows antivirus and computer load** during setup or in **Settings → Projects & code** for guidance. To check Defender on a particular computer, select its environment in Settings first.

On Windows 11, you can keep your projects on a trusted Dev Drive. With Defender's performance mode and real-time protection on, Defender scans files after they open. Scans happen later, which can reduce delays and gives threats more time to run. See [Set up a Dev Drive](https://learn.microsoft.com/windows/dev-drive) and [Protect a Dev Drive with performance mode](https://learn.microsoft.com/defender-endpoint/microsoft-defender-endpoint-antivirus-performance-mode).

To see which folders, file types, and processes account for the most scan time, use Microsoft's [Defender performance analyzer](https://learn.microsoft.com/defender-endpoint/tune-performance-defender-antivirus) while you run a build or install packages. Compare recordings from the same workload to see whether moving it to a Dev Drive helped.

### Leave folders out of the scans

If a Dev Drive is not possible, you can leave folders out of Defender's scans. Defender then does not check what is in them, so a harmful package that an agent installs there goes unnoticed. Leave out only folders whose contents you trust.

1. Open **Settings**, **Projects & code**, **Windows antivirus and computer load** on the computer that runs Concordia.
2. Tick the folders. You can choose projects, the agents' copies of your projects, and Concordia's logs. Nothing is ticked for you.
3. Choose **Leave the ticked folders out** and answer the question from Windows. It asks once, for Windows PowerShell.

The page then shows what Windows confirmed. **Scan these folders again** takes back everything Concordia left out, also for projects you deleted or moved.

- Subfolders are left out too, except those behind links such as junctions. See [Microsoft's page on exclusions](https://learn.microsoft.com/defender-endpoint/microsoft-defender-antivirus-exclusions-overview).
- Folders you left out in Windows Security yourself stay as they are. If you remove one of Concordia's folders there and add the same folder again by hand, Concordia still takes it for its own.
- Drives, Windows, programs, your whole user folder and network folders cannot be chosen. Concordia's database and caches cannot either, because files from outside lie in the same folders.
- The choice is missing when Defender is off, when another antivirus protects the computer, or when an organization manages Defender.
- Agents cannot change this.

## Good to know

- Concordia tells what a program does from its name and its command. It does not store the command, and it does not look into other programs.
- The list is read every three seconds, and only while it is open. The bars are read every 15 seconds while the app is visible. Measured on a 4-core Linux computer, the open list costs less than 1 percent of one core. While it is closed, the list of programs is not read at all.
- To hide the bars, turn off **Processor and memory** in **Settings → Look → Sidebar → Navigation entries**.
- With several computers connected, the bars show the main one. The list lets you choose.
- When a computer is in real trouble, the sidebar also [shows a warning](./background-service.md#keep-the-server-responsive-under-memory-pressure-linux).
