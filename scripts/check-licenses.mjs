import { existsSync, readFileSync } from 'node:fs';

const required = ['dist/LICENSE', 'dist/THIRD_PARTY_LICENSES.txt'];

let failed = false;
for (const file of required) {
  if (!existsSync(file)) {
    console.error(`Missing license file: ${file}`);
    failed = true;
  }
}

if (!failed) {
  const text = readFileSync('dist/THIRD_PARTY_LICENSES.txt', 'utf8');
  for (const name of ['gpt-tokenizer', 'tiktoken', 'fflate']) {
    if (!text.includes(name)) {
      console.error(`Third-party license file is missing an entry for ${name}`);
      failed = true;
    }
  }
}

if (failed) process.exit(1);
console.log('License files are present in dist/.');
