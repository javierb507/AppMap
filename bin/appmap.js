#!/usr/bin/env node
const readline = require('readline');
const { run } = require('../lib/cli');

/** Anything but a clear yes, Ctrl+C and Ctrl+D included, is a no. */
function ask(question) {
  return new Promise((resolve) => {
    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    const giveUp = () => {
      process.stdout.write('\n');
      resolve(false);
    };
    prompt.once('close', giveUp);
    prompt.question(`${question} [y/N] `, (answer) => {
      prompt.off('close', giveUp);
      prompt.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });
}

// `appmap list | head` closes the pipe early
process.stdout.on('error', (err) => {
  if (err.code !== 'EPIPE') throw err;
  process.exit();
});

run(process.argv.slice(2), {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
  ask: process.stdin.isTTY && process.stdout.isTTY ? ask : null,
  width: process.stdout.isTTY ? process.stdout.columns : Infinity,
  port: process.env.APPMAP_PORT || 10000
}).then((code) => { process.exitCode = code; });
