#!/usr/bin/env node
import { capitalize } from './strings.js';

const [command, ...args] = process.argv.slice(2);

if (command === 'capitalize') {
  console.log(capitalize(args.join(' ')));
} else {
  console.error('usage: kitbag capitalize <text...>');
  process.exit(1);
}
