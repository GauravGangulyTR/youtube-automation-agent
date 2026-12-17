#!/usr/bin/env node
// npm run doctor:network — checks DNS + HTTPS to every service the agent uses.
require('dotenv').config();
const { configureNetwork, runNetworkDoctor } = require('../utils/network');

(async () => {
  const applied = configureNetwork(process.env);
  console.log('Network doctor');
  console.log(`  Proxy: ${applied.proxy || 'none'}   IPv4-first DNS: ${applied.ipv4First ? 'on' : 'off'}   NO_PROXY: ${process.env.NO_PROXY || process.env.no_proxy || '-'}`);
  const report = await runNetworkDoctor();
  for (const item of report.results) {
    const ok = item.dns && item.https;
    console.log(`\n${ok ? '[OK]  ' : '[FAIL]'} ${item.host}  — ${item.purpose}`);
    console.log(`       DNS: ${item.dns ? item.addresses.slice(0, 3).join(', ') : 'failed'}`);
    if (item.dns) console.log(`       HTTPS: ${item.https ? `HTTP ${item.status} in ${item.ms} ms` : 'failed'}`);
    if (item.error) console.log(`       Error: ${item.error}`);
  }
  console.log('\nHints:');
  for (const hint of report.hints) console.log(`  - ${hint}`);
  process.exit(report.ok ? 0 : 1);
})().catch(error => {
  console.error(`Network doctor crashed: ${error.message}`);
  process.exit(2);
});
