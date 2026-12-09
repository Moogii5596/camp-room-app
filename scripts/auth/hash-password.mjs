#!/usr/bin/env node
// AUTH_HASH үүсгэнэ (нэр + нууц үгийн PBKDF2-SHA256). Нууц үгийг аргументаар биш, stdin-ээр авна.
//   node scripts/auth/hash-password.mjs <нэр>     → нууц үгийг асууна (дэлгэцэнд харуулахгүй)
//   node scripts/auth/hash-password.mjs <нэр> | npx wrangler secret put AUTH_HASH -c worker/wrangler.toml
// Алгоритм нь worker/src/auth/crypto.ts-тэй ижил байх ёстой.
import { createInterface } from 'node:readline';

const username = process.argv[2];
if (!username) {
  console.error('Хэрэглээ: node scripts/auth/hash-password.mjs <нэр>');
  process.exit(1);
}
const ITER = 100_000;
const b64url = (u) => Buffer.from(u).toString('base64url');

const readPassword = () =>
  new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      let s = '';
      process.stdin.on('data', (d) => (s += d)).on('end', () => resolve(s.replace(/\r?\n$/, '')));
      return;
    }
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    process.stderr.write('Нууц үг: ');
    rl._writeToOutput = () => {}; // нууц үгийг дэлгэцэнд харуулахгүй
    rl.question('', (a) => {
      rl.close();
      process.stderr.write('\n');
      resolve(a);
    });
  });

const password = await readPassword();
if (password.length < 10) {
  console.error('Нууц үг дор хаяж 10 тэмдэгт байна.');
  process.exit(1);
}
const enc = new TextEncoder();
const salt = crypto.getRandomValues(new Uint8Array(16));
const material = `${username.trim().toLowerCase()}\u0000${password}`;
const key = await crypto.subtle.importKey('raw', enc.encode(material), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
const hash = ['pbkdf2-sha256', ITER, b64url(salt), b64url(new Uint8Array(bits))].join('$');
// stdout = цэвэр утга (`wrangler secret put`-д pipe хийнэ). stderr = `.dev.vars`-д хуулах мөр:
// dotenv `$...`-г хувьсагч гэж задалдаг; `\$` escape wrangler 4.x-д ажиллахгүй → утгыг single quote-оор хүрээлнэ.
process.stderr.write(`.dev.vars мөр:\nAUTH_HASH='${hash}'\n`);
process.stdout.write(hash + '\n');
