10 runs of T3 Code, 10 of Concordia, 10 of T3 Code against itself. Measured again: 20 runs of T3 Code, 20 of Concordia, 20 of T3 Code against itself. Measured again: 20 runs of T3 Code, 20 of Concordia, 20 of T3 Code against itself. Median (middle half).

| Id                            | Unit                |  T3 Code v0.1.17 |        Concordia | Difference |       95% interval | Equal sides differ by |                  |
| :---------------------------- | :------------------ | ---------------: | ---------------: | ---------: | -----------------: | --------------------: | :--------------- |
| `start-to-typing`             | ms                  | 1870 (1731–1980) | 1862 (1697–1965) |         0% |    -183.5 to 118.6 |                 107.9 | within the noise |
| `reload-to-typing`            | ms                  | 1051 (1045–1075) | 1083 (1061–1122) |        +3% |         -6 to 76.7 |                  10.4 | within the noise |
| `open-long`                   | ms                  |       56 (55–58) |       57 (55–59) |        +1% |          -2.9 to 4 |                   0.8 | within the noise |
| `switch`                      | ms                  |       45 (45–47) |       48 (45–50) |        +5% |        -1.6 to 4.7 |                   1.1 | within the noise |
| `send-1`                      | ms                  |     106 (99–108) |      99 (91–108) |        -6% |       -17.9 to 5.6 |                  13.4 | within the noise |
| `done-1`                      | ms                  |       67 (61–71) |       73 (59–75) |        +9% |        -11 to 13.6 |                   3.5 | within the noise |
| `send-new-1`                  | ms                  |    272 (242–297) |    278 (268–287) |        +2% |      -30.5 to 40.9 |                   4.9 | within the noise |
| `send-14`                     | ms                  |    142 (137–145) |    122 (110–130) |       -14% |      -33.7 to -6.1 |                   5.6 | faster or less   |
| `done-14`                     | ms                  |       64 (58–75) |       71 (64–78) |       +12% |         -7.3 to 19 |                   0.5 | within the noise |
| `send-new-14`                 | ms                  |    570 (548–598) |    562 (526–607) |        -1% |      -78.2 to 48.8 |                   7.3 | within the noise |
| `key-to-letter`               | ms                  |      6.2 (6–6.8) |    6.5 (6.1–6.7) |        +6% |        -0.5 to 0.7 |                   0.3 | within the noise |
| `memory-start.1-chat`         | MB                  |    349 (349–350) |    357 (354–360) |        +2% |        3.9 to 10.9 |                     0 | slower or more   |
| `window-memory-start.1-chat`  | MB                  |       48 (48–49) |       50 (49–50) |        +2% |         0.3 to 1.6 |                   0.7 | slower or more   |
| `processes-turn-1.1-chat`     | processes           |       51 (51–51) |       50 (50–50) |        -2% |           -1 to -1 |                     0 | faster or less   |
| `cpu-turn-1.1-chat`           | s of processor time | 0.82 (0.79–0.89) |  0.8 (0.77–0.86) |        -2% |        -0.1 to 0.1 |                   0.1 | within the noise |
| `cpu-idle.1-chat`             | s of processor time | 0.34 (0.32–0.36) | 0.34 (0.33–0.36) |        -1% |             0 to 0 |                     0 | within the noise |
| `processes-idle.1-chat`       | processes           |          8 (8–8) |          8 (8–8) |         0% |             0 to 0 |                     0 | within the noise |
| `memory-hour.1-chat`          | MB                  |    358 (356–359) |    362 (360–364) |        +1% |         1.8 to 7.8 |                   0.1 | slower or more   |
| `window-memory-hour.1-chat`   | MB                  |       66 (66–66) |       68 (67–68) |        +2% |         0.8 to 1.4 |                     0 | slower or more   |
| `processes-turn-14.1-chat`    | processes           |       92 (92–92) |       40 (40–40) |       -57% |         -52 to -52 |                     0 | faster or less   |
| `cpu-turn-14.1-chat`          | s of processor time |  1.18 (1.16–1.3) | 0.92 (0.81–0.97) |       -22% |       -0.4 to -0.2 |                   0.1 | faster or less   |
| `memory-start.8-chats`        | MB                  |    353 (352–354) |    360 (357–364) |        +2% |        2.1 to 11.8 |                   0.7 | slower or more   |
| `window-memory-start.8-chats` | MB                  |       50 (50–50) |       51 (51–51) |        +2% |         0.7 to 1.4 |                   0.2 | slower or more   |
| `processes-turn-1.8-chats`    | processes           |       56 (56–56) |       55 (55–55) |        -2% |           -1 to -1 |                     0 | faster or less   |
| `cpu-turn-1.8-chats`          | s of processor time | 0.85 (0.78–0.88) | 0.88 (0.82–0.99) |        +4% |        -0.1 to 0.2 |                     0 | within the noise |
| `processes-turn-14.8-chats`   | processes           |       93 (93–93) |       40 (40–40) |       -57% |         -53 to -53 |                     0 | faster or less   |
| `cpu-turn-14.8-chats`         | s of processor time | 1.07 (1.04–1.12) | 0.84 (0.79–0.89) |       -22% |       -0.3 to -0.1 |                     0 | faster or less   |
| `cpu-idle.8-chats`            | s of processor time | 1.51 (1.41–1.69) | 1.49 (1.41–1.55) |        -1% |        -0.3 to 0.1 |                     0 | within the noise |
| `processes-idle.8-chats`      | processes           |          6 (6–6) |          2 (2–2) |       -67% |           -4 to -4 |                     0 | faster or less   |
| `memory-hour.8-chats`         | MB                  |    390 (385–401) |    332 (329–342) |       -15% |    -190.3 to -44.8 |                   5.8 | faster or less   |
| `window-memory-hour.8-chats`  | MB                  |       73 (72–73) |       73 (73–74) |        +1% |         0.1 to 1.8 |                   0.2 | slower or more   |
| `limit.steps`                 | steps               |          3 (3–3) |          0 (0–0) |      -100% |           -3 to -3 |                     0 | faster or less   |
| `limit.ms`                    | ms                  |    799 (764–815) | 2874 (1838–3506) |      +260% |   1146.2 to 2667.6 |                   5.3 | slower or more   |
| `away-one-turn.steps`         | steps               |          1 (1–1) |          1 (1–1) |         0% |             0 to 0 |                     0 | within the noise |
| `away-one-turn.ms`            | ms                  |     106 (97–116) |    139 (122–145) |       +31% |          9 to 47.4 |                   9.8 | slower or more   |
| `away-six-turns.steps`        | steps               |          4 (4–4) |          5 (5–5) |       +25% |             1 to 1 |                     0 | slower or more   |
| `away-six-turns.ms`           | ms                  | 1293 (1283–1309) | 1619 (1582–1633) |       +25% |     278.4 to 353.6 |                   0.6 | slower or more   |
| `two-wait.steps`              | steps               |          4 (4–4) |          3 (3–3) |       -25% |           -1 to -1 |                     0 | faster or less   |
| `two-wait.ms`                 | ms                  | 1770 (1725–1777) |    543 (529–561) |       -69% | -1260.2 to -1173.3 |                  43.5 | faster or less   |
| `fresh-chat.steps`            | steps               |          2 (2–2) |          1 (1–1) |       -50% |           -1 to -1 |                     0 | faster or less   |
| `fresh-chat.ms`               | ms                  |    353 (344–392) |    280 (275–286) |       -20% |    -124.9 to -40.4 |                  14.1 | faster or less   |
| `all-accounts.steps`          | steps               |          1 (1–1) |          1 (1–1) |         0% |             0 to 0 |                     0 | within the noise |
| `all-accounts.ms`             | ms                  |       71 (68–78) |       61 (55–66) |       -14% |         -23 to 2.7 |                   0.3 | within the noise |
