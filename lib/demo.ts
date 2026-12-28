// True on the public demo build (NEXT_PUBLIC_DEMO_MODE=true). The demo holds
// only invented data, so anything that would reach a real outside system --
// today, the union's marketing app at /marketing -- is switched off there.
export const IS_DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';
