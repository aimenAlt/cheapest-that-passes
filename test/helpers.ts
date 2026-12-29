/** Stand-ins that several test files share. */
import { spawn } from 'node:child_process';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

import { ready } from '../src/job.ts';
import type { Job, Json, ReadyJob, Reply } from '../src/types.ts';

/** A finished reply with 50 tokens each way. */
export const says = (answer: Json, more: Partial<Reply> = {}): Reply => ({
  text: JSON.stringify(answer),
  ending: 'done',
  inputTokens: 50,
  outputTokens: 50,
  ...more,
});

/** The big one is always right. The small one calls everything a todo. */
export const JOB: Job = {
  instructions: 'Sort it',
  pass: 1,
  providers: {
    fake: async ({ model, input }) =>
      says({ kind: model === 'big' && /at \d/.test(input) ? 'event' : 'todo' }),
  },
  models: [
    { model: 'fake:big', price: { input: 10, output: 10 } },
    { model: 'fake:small', price: { input: 1, output: 1 } },
  ],
  cases: [
    { id: 'a', input: 'buy milk', expect: { kind: 'todo' } },
    { id: 'b', input: 'dentist at 5', expect: { kind: 'event' } },
  ],
};
export const jobWith = (more: Partial<Job> = {}): ReadyJob => ready({ ...JOB, ...more });

/** Stands in for the network, and keeps what was sent. */
export function stub(reply: unknown, status = 200) {
  const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
  const net = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    sent.push({ url, headers, body: init.body as string });
    return new Response(JSON.stringify(reply), { status });
  }) as typeof fetch;
  return { sent, fetch: net };
}

/** Runs a program without a terminal. Real keys on this computer are kept out. */
export function runProgram(
  program: string,
  args: string[],
  cwd: string,
  env: Record<string, string> = {},
) {
  const { PATH = '', HOME = '', DENO_DIR } = process.env;
  const clean = { PATH, HOME, ...(DENO_DIR && { DENO_DIR }), DENO_NO_UPDATE_CHECK: '1', ...env };
  const child = spawn(program, args, { cwd, env: clean });
  child.stdin.end();
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return new Promise<{ out: string; code: number | null }>((done) =>
    child.on('close', (code) => done({ out, code })),
  );
}

/** Runs a file with Node or Deno, whichever runs the tests. */
export const runFile = (file: string, args: string[], cwd: string, env?: Record<string, string>) =>
  runProgram(
    process.execPath,
    [...('Deno' in globalThis ? ['run', '-A'] : []), file, ...args],
    cwd,
    env,
  );

/** A company on this computer. "big" is right, and "small" says that nothing is urgent. */
export async function standIn() {
  const seen: { headers: IncomingHttpHeaders; body: string }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (d) => (body += d));
    request.on('end', () => {
      seen.push({ headers: request.headers, body });
      const { model, messages } = JSON.parse(body);
      const charged = messages[1].content.includes('charged');
      const answer = {
        team: charged ? 'billing' : 'sales',
        urgent: charged && model === 'big',
        summary: 'Some words',
      };
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
        }),
      );
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return { seen, url: `http://127.0.0.1:${port}/v1`, close: () => server.close() };
}
