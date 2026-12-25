import { z } from 'zod';

// Zod 4 probes `new Function` for its fast path. Our CSP blocks that (no unsafe-eval), which would log a violation on
// every load, so the probe is turned off. Import this before anything that parses.
z.config({ jitless: true });
