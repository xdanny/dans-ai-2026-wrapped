// Exercise the live controls against three sealed builds. Never write results to the ledger.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { play } from "../hyperplane/scripts/controller.mjs";
import { timedLaunch } from "../hyperplane/scripts/timing.mjs";
import { dialLock } from "../hyperplane/scripts/dial.mjs";
import { harvestCue } from "../hyperplane/scripts/playtest.mjs";
import { captureRoute } from "../hyperplane/scripts/routes.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
for(const [dir,signal] of [
  ["hyperplane","harvest"],
  ["hyperplane/evidence/reproduction","ringOpen"],
  ["hyperplane-proof","harvestWindow"]
]){
  const game=join(root,dir,"game");
  const duration=JSON.parse(readFileSync(join(root,dir,"evidence/v3/duration.json"),"utf8"));
  const c=await play(game,{channel:process.env.BROWSER_CHANNEL,viewport:{width:960,height:540}});
  let seen=0;
  try {
    for(let i=0;i<2;i++){
      await c.enter();
      const aim=await dialLock(c);
      assert.equal(aim.hop,i);
      assert.equal(aim.course,0);
      assert.equal(aim.lock,true);
      assert(Object.hasOwn(aim,signal),"Cue absent in "+dir);
      const full=await c.hold();
      await c.release();
      const released=await c.telemetry();
      const launch=timedLaunch(full,released);
      const until=Date.now()+45_000;
      let end=released, tapped=false;
      while(end.phase==="flying"){
        if(!tapped&&harvestCue(end)){
          seen++;tapped=true;
          await c.press("Space");
        }
        assert(Date.now()<until,"Timed out during live launch");
        await c.page.waitForTimeout(70);
        end=await c.telemetry();
      }
      captureRoute(aim,full,end);
      assert.equal(end.phase,"bloom");
      const ms=Math.round(end.t*1000);
      assert(ms>0&&ms<=13_010);
      if(dir==="hyperplane-proof"){
        assert.equal(launch.angle,duration.flights[i].angle);
        assert.equal(ms,duration.flights[i].flightMs);
      }
      assert.equal(c.errors.length,0,c.errors[0]);
      console.log(dir,"hop",i+1,launch.angle+"°",ms+" ms",signal,tapped?"tapped":"no flash");
    }
    const inputs=await c.inputs();
    assert(inputs.length>0&&inputs.every(e=>e.trusted===true));
    assert(seen>0,"No live pollen cue observed for "+dir);
  } finally {await c.close()}
}
