# Security

## Report a problem

Report a vulnerability privately: on GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a public issue for it. Keep credentials, pairing links, and personal chat data out of the report too.

Say which commit you used, your system, and the steps. One person reads the reports, so an answer can take some days. There is no reward. When the problem is fixed, the advisory names you, unless you do not want that.

If T3 Code has the same problem, report it to [T3 Tools](https://github.com/pingdotgg/t3code/security) as well.

One person makes Concordia with coding agents. Only the newest version and the newest state of the `main` branch get fixes.

## What to expect

Concordia runs coding agents and terminals with the privileges of the OS account running the environment. A full-access client session can execute commands as that account. Pair only trusted clients, limit session scopes where available, and revoke access from Sharing & access.

So it is not a vulnerability that an agent in Full access runs commands, or that somebody who already controls your OS account can read Concordia's files. It is one when somebody gets in without pairing, does more than their session allows, or gets a secret out.

Concordia uses a separate home and Electron profile. Use a scratch CONCORDIA_HOME to verify changes. Keep production credentials and data out of fixtures.

See [environment authentication](docs/internals/04_environment-auth.md) for the session and scope model, and [remote access](docs/user/remote-access.md) for private network and SSH usage.
