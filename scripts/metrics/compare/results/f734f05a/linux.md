| Id                            | Unit      | T3 Code v0.1.17  | Concordia f734f05a | Diff  | 95% interval of diff | T3 v T3 | Verdict | 434e0dff: T3 / Conc. | 434e0dff     |
| :---------------------------- | :-------- | :--------------- | :----------------- | :---- | :------------------- | :------ | :------ | :------------------- | :----------- |
| `start-to-typing`             | ms        | 2141 (2090–2205) | 2069 (1996–2116)   | -3%   | -169 to -19          | 43      | better  | 1870 / 1862          | 0% equal     |
| `reload-to-typing`            | ms        | 1322 (1310–1440) | 1249 (1188–1319)   | -6%   | -222 to 13           | 26      | equal   | 1051 / 1083          | +3% equal    |
| `open-long`                   | ms        | 81 (71–94)       | 83 (78–85)         | +2%   | -14 to 14            | 5.7     | equal   | 56 / 57              | +1% equal    |
| `switch`                      | ms        | 68 (64–68)       | 63 (61–70)         | -6%   | -7.6 to 5.5          | 1.5     | equal   | 45 / 48              | +5% equal    |
| `send-1`                      | ms        | 171 (160–174)    | 158 (152–165)      | -8%   | -22 to 3.3           | 5.7     | equal   | 106 / 99             | -6% equal    |
| `done-1`                      | ms        | 113 (108–117)    | 109 (105–118)      | -4%   | -13 to 8.9           | 1.9     | equal   | 67 / 73              | +9% equal    |
| `send-new-1`                  | ms        | 423 (392–478)    | 365 (360–378)      | -14%  | -118 to -15          | 2.3     | better  | 272 / 278            | +2% equal    |
| `send-14`                     | ms        | 195 (186–201)    | 180 (171–192)      | -7%   | -31 to 3.2           | 3.9     | equal   | 142 / 122            | -14% better  |
| `done-14`                     | ms        | 102 (97–109)     | 104 (101–107)      | +2%   | -8.5 to 9            | 4       | equal   | 64 / 71              | +12% equal   |
| `send-new-14`                 | ms        | 844 (786–891)    | 683 (631–712)      | -19%  | -247 to -82          | 7.2     | better  | 570 / 562            | -1% equal    |
| `key-to-letter`               | ms        | 9.3 (9.2–9.6)    | 9.3 (9–9.6)        | 0%    | -4.0 to 0.4          | 0.2     | equal   | 6.2 / 6.5            | +6% equal    |
| `memory-start.1-chat`         | MB        | 354 (352–356)    | 352 (347–354)      | 0%    | -7.8 to 1.3          | 2.8     | equal   | 349 / 357            | +2% WORSE    |
| `window-memory-start.1-chat`  | MB        | 48 (48–49)       | 48 (48–48)         | 0%    | -0.7 to 0.1          | 0.2     | equal   | 49 / 50              | +2% WORSE    |
| `processes-turn-1.1-chat`     | processes | 51 (51–51)       | 16 (16–16)         | -69%  | -35 to -35           | 0       | better  | 51 / 50              | -2% better   |
| `cpu-turn-1.1-chat`           | s cpu     | 1.2 (1.13–1.26)  | 1.03 (0.98–1.06)   | -14%  | -0.26 to -0.06       | 0.08    | better  | 0.82 / 0.80          | -2% equal    |
| `cpu-idle.1-chat`             | s cpu     | 0.51 (0.5–0.52)  | 0.47 (0.45–0.49)   | -7%   | -0.06 to -0.01       | 0.01    | better  | 0.34 / 0.34          | -1% equal    |
| `processes-idle.1-chat`       | processes | 8 (8–8)          | 2 (2–2)            | -75%  | -6 to -6             | 0       | better  | 8 / 8                | 0% equal     |
| `memory-hour.1-chat`          | MB        | 359 (357–360)    | 333 (330–357)      | -7%   | -30 to 70            | 0.5     | equal   | 358 / 362            | +1% WORSE    |
| `window-memory-hour.1-chat`   | MB        | 67 (66–67)       | 66 (65–66)         | 0%    | -2.1 to -0.1         | 0.1     | better  | 66 / 68              | +2% WORSE    |
| `processes-turn-14.1-chat`    | processes | 99 (94–99)       | 26 (26–26)         | -74%  | -73 to -66           | 0       | better  | 92 / 40              | -57% better  |
| `cpu-turn-14.1-chat`          | s cpu     | 1.73 (1.67–1.81) | 1.17 (1.13–1.24)   | -32%  | -0.67 to -0.42       | 0.04    | better  | 1.18 / 0.92          | -22% better  |
| `memory-start.8-chats`        | MB        | 357 (353–357)    | 355 (351–355)      | -1%   | -5.9 to 1.7          | 3.2     | equal   | 354 / 360            | +2% WORSE    |
| `window-memory-start.8-chats` | MB        | 50 (50–51)       | 50 (50–50)         | -1%   | -0.8 to -0.2         | 0.2     | better  | 50 / 51              | +2% WORSE    |
| `processes-turn-1.8-chats`    | processes | 56 (56–56)       | 17 (17–17)         | -70%  | -39 to -39           | 0       | better  | 56 / 55              | -2% better   |
| `cpu-turn-1.8-chats`          | s cpu     | 1.17 (1.15–1.2)  | 1.05 (0.99–1.11)   | -9%   | -0.19 to -0.05       | 0.09    | better  | 0.85 / 0.88          | +4% equal    |
| `processes-turn-14.8-chats`   | processes | 99 (99–99)       | 25 (24–25)         | -75%  | -75 to -74           | 5       | better  | 93 / 40              | -57% better  |
| `cpu-turn-14.8-chats`         | s cpu     | 1.58 (1.55–1.64) | 0.97 (0.92–1.11)   | -38%  | -0.71 to -0.44       | 0.05    | better  | 1.07 / 0.84          | -22% better  |
| `cpu-idle.8-chats`            | s cpu     | 1.88 (1.78–2.08) | 1.93 (1.87–1.97)   | +3%   | -0.46 to 0.18        | 0.01    | equal   | 1.51 / 1.49          | -1% equal    |
| `processes-idle.8-chats`      | processes | 6 (6–6)          | 2 (2–2)            | -67%  | -4 to -4             | 0       | better  | 6 / 2                | -67% better  |
| `memory-hour.8-chats`         | MB        | 386 (373–387)    | 332 (328–340)      | -14%  | -59 to -28           | 2.6     | better  | 390 / 332            | -15% better  |
| `window-memory-hour.8-chats`  | MB        | 73 (73–73)       | 72 (72–73)         | -1%   | -1 to -0.3           | 0.4     | better  | 73 / 73              | +1% WORSE    |
| `limit.steps`                 | steps     | 3 (3–3)          | 0 (0–0)            | -100% | -3 to -3             | 0       | better  | 3 / 0                | -100% better |
| `limit.ms`                    | ms        | 956 (924–1001)   | 2770 (1629–3880)   | +190% | 1027 to 2888         | 5.8     | WORSE   | 799 / 2874           | +260% WORSE  |
| `away-one-turn.steps`         | steps     | 1 (1–1)          | 1 (1–1)            | 0%    | 0 to 0               | 0       | equal   | 1 / 1                | 0% equal     |
| `away-one-turn.ms`            | ms        | 138 (131–151)    | 164 (155–172)      | +20%  | 5.5 to 38            | 5.3     | WORSE   | 106 / 139            | +31% WORSE   |
| `away-six-turns.steps`        | steps     | 4 (4–4)          | 5 (5–5)            | +25%  | 1 to 1               | 0       | WORSE   | 4 / 5                | +25% WORSE   |
| `away-six-turns.ms`           | ms        | 1386 (1370–1437) | 1676 (1663–1711)   | +21%  | 234 to 337           | 4.1     | WORSE   | 1293 / 1619          | +25% WORSE   |
| `two-wait.steps`              | steps     | 4 (4–4)          | 3 (3–3)            | -25%  | -1 to -1             | 0       | better  | 4 / 3                | -25% better  |
| `two-wait.ms`                 | ms        | 1759 (1734–1777) | 619 (607–639)      | -65%  | -1164 to -1100       | 3.2     | better  | 1770 / 543           | -69% better  |
| `fresh-chat.steps`            | steps     | 2 (2–2)          | 1 (1–1)            | -50%  | -1 to -1             | 0       | better  | 2 / 1                | -50% better  |
| `fresh-chat.ms`               | ms        | 455 (436–519)    | 357 (333–365)      | -22%  | -197 to -69          | 20      | better  | 353 / 280            | -20% better  |
| `all-accounts.steps`          | steps     | 1 (1–1)          | 1 (1–1)            | 0%    | 0 to 0               | 0       | equal   | 1 / 1                | 0% equal     |
| `all-accounts.ms`             | ms        | 106 (95–113)     | 88 (81–97)         | -17%  | -29 to -0.5          | 12      | better  | 71 / 61              | -14% equal   |
