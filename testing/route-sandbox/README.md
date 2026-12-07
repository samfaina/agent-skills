# kitbag

A tiny library of string, number and date helpers with a command line, and a throwaway sandbox for testing `route-tickets` from [samfaina/agent-skills](https://github.com/samfaina/agent-skills). It was created by `testing/route-sandbox.sh` in that repo, which also resets it between runs. See its `TESTING.md`.

## Usage

```js
import { capitalize, average, formatDate } from 'kitbag';

capitalize('hello'); // 'Hello'
average([1, 2, 3]); // 2
formatDate(new Date(Date.UTC(2026, 0, 31))); // '2026-01-31'
```

```bash
kitbag capitalize hello world   # Hello world
```
