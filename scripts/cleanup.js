#!/usr/bin/env node
'use strict';

// npm run cleanup             -> show what would be removed
// npm run cleanup -- --apply  -> actually delete the files
require('dotenv').config();
const { Database } = require('../database/db');
const { CleanupService } = require('../utils/cleanup-service');

(async () => {
  const apply = process.argv.includes('--apply') || process.argv.includes('--yes');
  const db = new Database();
  await db.initialize();
  try {
    const result = await new CleanupService(db).run({ dryRun: !apply });
    for (const file of result.files) {
      console.log(`${apply ? 'deleted' : 'would delete'}  ${(file.bytes / 1048576).toFixed(1).padStart(7)} MB  ${file.path}  (${file.reason})`);
    }
    console.log(result.fileCount
      ? `${apply ? 'Freed' : 'Would free'} ${result.totalMB} MB in ${result.fileCount} files.${apply ? '' : ' Run "npm run cleanup -- --apply" to delete.'}`
      : 'Nothing to clean up.');
    if (result.skippedOrphans) console.log('A generation job is running, so unreferenced files were left alone this time.');
  } finally {
    await db.close().catch(() => {});
  }
})().catch(error => {
  console.error(`Cleanup failed: ${error.message}`);
  process.exit(1);
});
