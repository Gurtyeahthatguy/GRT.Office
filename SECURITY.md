# Security

## Supported versions

| Version | Security fixes |
|---|---|
| 1.0.x | Yes |
| Before 1.0 | No |

Security fixes come out as 1.0.x releases, for every program at once, and
change nothing else.

## Reporting a vulnerability

Report it privately through GitHub: the **Security** tab of this repository,
then **Report a vulnerability**. Please do not open a public issue for it.

Useful to include: the program and its version, what an attacker can reach,
and the smallest file or steps that show it. A file that triggers the problem
is welcome; it is only ever opened on a machine kept for testing.

Every report gets an answer. A confirmed problem is fixed in the next 1.0.x
release, and the release notes say what it was and who found it, unless the
reporter asks not to be named.

## What counts

GRT promises that the programs use no network, add nothing identifying to the
files they write, never run code that comes inside a document, and never lose
a document. Anything that breaks one of these is a vulnerability, as is
anything a crafted file can do beyond showing wrong content: reading or
writing other files, running code, or making a program use unbounded memory
or time.
