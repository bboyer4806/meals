import { createRequire } from 'node:module';
const require = createRequire('/opt/node-tools/node_modules/');
export const { chromium, devices } = require('playwright');
