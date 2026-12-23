# ENH-066: Solution approach

See the Design section of [ENH-066-specification.md](ENH-066-specification.md). Order of work: (1) converter with a fixture built from the real event structure, (2) `--rebuild` shared-folder fix, (3) duplicate filter hooked into the normal local run, (4) packager, (5) command flow, (6) one manual check in a real cloud session.

**Why scripts plus a command step, not one tool:** a Claude tool such as `list_events` cannot be called from a Python script, and no scriptable fetch exists. The command step only pages events and saves them as files; everything after that is ordinary, tested scripts.
