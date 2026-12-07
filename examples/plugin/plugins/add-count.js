// A user plugin: the step `add_count: N` runs `counter add N` of the student program in the scenario's work directory,
// where the program keeps count.txt. Scenarios use it to get the program into a state before they check something.
//
// In your own project write: import { definePlugin, runProcess, z } from 'tui-grade';
// Inside this repository the sources are tried first.
// shortcut: any error while loading src/ falls back to the package, which suits an example; a real project imports the package.
const { definePlugin, runProcess, z } = await import('../../../src/index.ts').catch(() => import('tui-grade'));

export default definePlugin(
  (app) => {
    app.step('add_count', {
      description: 'Setup: runs `counter add N` of the student program in the scenario work directory.',
      example: '- add_count: 5',
      params: z.number().int(),
      async run(ctx, n) {
        if (ctx.binaryPath === undefined) throw new Error('build_failed');
        const result = await runProcess({
          command: ctx.binaryPath,
          args: ['add', String(n)],
          cwd: ctx.workdir,
          stdin: 'closed',
          timeoutMs: ctx.limits.runTimeoutMs,
          outputLimitBytes: ctx.limits.outputLimitBytes,
        });
        // A step that throws fails its scenario with this message; the other scenarios go on.
        if (result.exitCode !== 0) throw new Error(`counter add ${n} exited with code ${result.exitCode}: ${result.stderr.trim()}`);
      },
    });
  },
  { name: 'add-count' },
);
