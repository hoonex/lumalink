'use strict';
const path=require('node:path');
const {execFileSync}=require('node:child_process');
// Preserve older readers' sync across a plausible single-target jump and gap.
execFileSync(process.execPath,['scripts/test-camera-transition-factors.cjs'],{
  cwd:path.resolve(__dirname,'..'),
  env:{...process.env,LUMA_DIST:'dist',LUMA_SCENARIO:'combined',LUMA_RUNS:'3',LUMA_REQUIRE_EXACT:'1'},
  stdio:'inherit',
});
