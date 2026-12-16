// Verify the redacted handoff offline. Node 22.23+. The default mode never runs game code.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { readFileSync, readdirSync, realpathSync, cpSync, mkdtempSync, rmSync, mkdirSync, copyFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
const root = dirname(fileURLToPath(import.meta.url))
const sha = data => createHash('sha256').update(data).digest('hex')
const bytes = name => readFileSync(join(root, name))
const hash = name => sha(bytes(name))
const json = name => JSON.parse(bytes(name))
const ev = key => json('evidence/' + key + '.json')
const digest = value => sha(JSON.stringify(value))
const names = (dir='') => readdirSync(join(root,dir), {withFileTypes:true}).flatMap(f=>{
  assert(f.isDirectory() || f.isFile(), 'Unexpected special file ' + f.name)
  const name = dir + f.name
  return f.isDirectory() ? names(name + '/') : [name]
})
const files = names().filter(file=>file!=='SHA256SUMS').sort()
const sums = files.map(file=>hash(file)+'  '+file+'\n').join('')
assert(sums === bytes('SHA256SUMS').toString(), 'File set or digest changed')
const manifest = ev('receipts')
assert(Object.keys(manifest).every(k=>/^(?:game|evidence)\/[a-zA-Z0-9._/-]+$/.test(k)&&!k.includes('..')))
const shared = Object.entries(manifest).filter(([f])=>/^game\/(assets|lib)\//.test(f))
assert.equal(shared.length,8)
const portrait = '1675fbb018f5d6dd1201ea2b47a052e56564a559d1ffe73e4f1f369e28aff56b'
assert.equal(manifest['game/assets/pilot.png'],portrait)
assert.equal(manifest['game/lib/three.module.js'] ?? manifest['game/lib/three.module.min.js'],
 'e2b5ee6bccd38fd6d8a2428546b83c5f2426d84b152ef82be8055556e3b40eb6')
for (const [file,expected] of Object.entries(manifest)) {
  assert(files.includes(file),file)
  assert.equal(hash(file),expected,file)
}
const {versions,board,latest} = ev('catalog')
const handoffs=json('handoffs.json')
const diagnostic=json('diagnostics.json')
const summary=json('summary.json')
assert.equal(summary.board,board.id)
// The corrections were applied to the sibling lab when the Mac assembled this repository.
assert.equal(summary.inputSha256,'94ab9969121c17c190558f96561bcaba27cb8c265b24d11dd7f071348146cb87')
assert.equal(summary.patch.sha256,'d7fc6df45cf7a79053f44f18569d6b939b57155163ee9783a8b4ba969d2d1a20')
for (const d of [diagnostic.splitBefore,diagnostic.splitAfter]) {
  assert.equal(d.sha256,ev('v1/build').sha256)
  assert(d.events.every(e=>e.trusted===true))
  assert.deepEqual(d.observations.map(o=>o.shortcut),[false,true])
  assert.deepEqual(d.flights.map(f=>f.flightMs),[9983,9683])
}
for(const d of [diagnostic.bonusBefore,diagnostic.bonusAfter]){
  assert.equal(d.workspaceSha256,ev('checks/revision-v1').workspaceSha256)
  assert(d.events.every(e=>e.trusted===true))
  assert.equal(d.cue.key,'harvestWindow')
  assert.equal(d.cue.shown,'Space for pollen')
}
assert.equal(diagnostic.bonusBefore.sourceRecognized,false)
assert.equal(diagnostic.bonusAfter.sourceRecognized,true)
assert.equal(diagnostic.bonusAfter.bonus,50)
assert.equal(diagnostic.art.sha256,ev('v2/build').sha256)
assert.equal(diagnostic.reset.sha256,ev('v2/build').sha256)
assert.deepEqual(diagnostic.reset.frames.map(f=>f.phase),['miss','aim'])
for(const f of diagnostic.reset.frames) assert.equal(hash('reset-'+f.tag+'.jpg'),f.sha256)
assert.equal(diagnostic.art.loads[0].sha256,portrait)
assert.equal(diagnostic.art.loads[1].sha256,handoffs[4].fileHashes['pippa.svg'])
assert(diagnostic.art.loads.every(r=>r.decodedImages===2 && !r.errors.length))
assert.equal(summary.builds.length,versions.length)
assert.equal(summary.inputSha256,'94ab9969121c17c190558f96561bcaba27cb8c265b24d11dd7f071348146cb87')
assert.deepEqual(handoffs.map(h=>h.key),board.tickets.map(t=>t.key))
const fresh = json('fresh.json'), concept = ev('concept/run'), reach = json('reach.json')
const model = 'gpt-6.3-astra'
assert.equal(hash('reach.json'),'0c7df787349e61699c56f31a8ffad81fc00401b9eaacf36b9accb4e1fb90cc0e')
assert.equal(reach.titleEvidence,null)
assert.equal(reach.goal,20_000_000)
assert.equal(reach.horizonMonths,12)
assert.equal(concept.definitionFingerprint,'a21ae41eb256772013ca195bafc75556da3584c97bd3e7f0efeb829fb5194495')
assert.equal(concept.runId,fresh.runId)
assert.equal(concept.model,model)
assert.equal(concept.runtime,'codex-sdk')
assert(Date.parse(summary.startedAt)<=Date.parse(concept.startedAt))
assert(Date.parse(fresh.cli[0].at)>=Date.parse(concept.startedAt))
assert(fresh.cli.slice(1).every(t=>Date.parse(t.at)>Date.parse(fresh.cli[0].at)&&Date.parse(t.at)<Date.parse(concept.endedAt)))
assert.equal(concept.state,'passed')
assert.equal(fresh.portraitSha256,portrait)
assert.deepEqual(fresh.cli.map(x=>[x.model,x.effort,x.sandbox]),['low','high','high'].map(e=>[model,e,'read-only']))
const threadIds = new Set()
function unique(id) {
  assert.match(id,/^[a-f0-9]{64}$/)
  assert(!threadIds.has(id),'Conversation or session reused')
  threadIds.add(id)
}
const pitchHash=hash('evidence/concept/pitch.md')
assert(!['6a3875d16b29a0286e93a93151fe0bba837ca56a6ee731b87c3425e6194a09c3',
 '00a58ab0e6c017a7e4bc8771b80be037bbd7852573915681678807b88007f709'].includes(pitchHash))
assert.deepEqual(concept.nodes.map(n=>n.id),['pitch','designer','gamer'])
for (const [i,n] of concept.nodes.entries()) {
  unique(n.conversation)
  assert.equal(n.phase,'passed')
  assert.equal(n.document.sha256,hash('evidence/concept/'+n.id+'.md'))
  assert.deepEqual(fresh.nodes[i],{id:n.id,conversation:n.conversation,calls:i?[{read:'pitch.md',exitCode:0,outputSha256:pitchHash}]:[]})
  if(i) assert(n.findings.some(f=>f.startsWith('CONFIRMED — '))&&!n.findings.some(f=>f.startsWith('FAIL — ')))
}
const plan=ev('board/plan')
assert.equal(plan.lane,board.id)
assert.equal(plan.tickets.length,4)
assert(plan.tickets.every(t=>t.status==='todo'&&Date.parse(t.createdAt)>Date.parse(concept.endedAt)))
assert.deepEqual(versions,versions.map((_,i)=>'v'+(i+1)))
assert.equal(latest,versions.at(-1))
assert.equal(board.tickets.length,versions.length+3)
const interventions=ev('interruptions')
const interrupted=interventions[0]
assert.equal(interrupted.state,'interrupted')
assert.equal(interrupted.ticketId,board.tickets[1].id)
assert.equal(interrupted.passed,false)
assert(Date.parse(interrupted.endedAt)<Date.parse(interrupted.requeuedAt))
assert(Date.parse(interrupted.requeuedAt)<Date.parse(ev('runs/'+handoffs[1].runId).startedAt))
unique(interrupted.conversation)
const originalFiles={...handoffs[0].fileHashes,'pilot.mjs':interrupted.preservedPilotSha256}
const originalRows=Object.entries(originalFiles).sort(([a],[b])=>a.localeCompare(b,'en'))
assert.equal(sha(originalRows.map(([f,h])=>f+'\0'+h+'\n').join('')),interrupted.workspaceSha256)
for (const [j,h] of handoffs.entries()) {
  const t=board.tickets[j], r=ev('runs/'+h.runId)
  assert.deepEqual(summary.tickets[j],{key:t.key,id:t.id,runId:h.runId,title:t.title})
  unique(r.conversation)
  if(j>0) assert(Date.parse(r.startedAt)>Date.parse(ev('runs/'+handoffs[j-1].runId).endedAt))
  for (const id of ['designer','gamer']) assert.equal(h.fileHashes[id+'.md'],hash('evidence/concept/'+id+'.md'))
}
assert.equal(interventions.length,5)
const reset=interventions[3], bad=diagnostic.discarded
assert.equal(reset.state,'discarded')
assert.equal(reset.creditedMs,0)
assert.equal(reset.error,bad.failure)
assert.equal(reset.checkpointSha256,bad.checkpointSha256)
assert.equal(reset.sha256,ev('v3/build').sha256)
assert.equal(reset.sha256,bad.sha256)
assert.equal(reset.startedAt,bad.startedAt)
assert.equal(reset.flightsAtCheckpoint,54)
assert.equal(reset.supervisorExit,1)
assert.equal(bad.original.power,0.9998214287417275)
assert.equal(bad.original.samples[0][0],67)
assert.equal(bad.original.samples.length,22)
assert(bad.tests.asRecorded.firstError>0.00051&&bad.tests.saturation.maxError<0.00051)
assert(Date.parse(reset.startedAt)<Date.parse(reset.at)&&Date.parse(reset.at)<Date.parse(reset.resumedAt))
const second=interventions[4], tooLong=diagnostic.overLimit, practice=diagnostic.dial
assert(Date.parse(reset.resumedAt)<Date.parse(second.startedAt))
assert(Date.parse(second.startedAt)<Date.parse(second.at)&&Date.parse(second.at)<Date.parse(second.resumedAt))
assert(Date.parse(second.resumedAt)<Date.parse(ev('v3/duration').startedAt))
assert.equal(second.state,'discarded')
assert.equal(second.creditedMs,0)
assert.equal(second.supervisorExit,1)
assert.equal(second.flightsAtCheckpoint,72)
assert.equal(second.checkpointSha256,tooLong.checkpointSha256)
assert.equal(second.startedAt,tooLong.startedAt)
assert.equal(second.sha256,reset.sha256)
assert.equal(second.sha256,tooLong.sha256)
assert.equal(tooLong.observed.flightMs,13725)
assert.equal(tooLong.observed.angle,26)
assert.equal(tooLong.limitMs,13010)
assert(tooLong.observed.flightMs>tooLong.limitMs)
assert.equal(practice.sha256,reset.sha256)
assert(practice.events.every(e=>e.trusted===true))
assert.deepEqual(practice.observations[1].dial.filter(t=>t.lock).map(t=>t.angle),[26,25,24,9,9])
assert.equal(practice.flights[1].angle,9)
assert.equal(practice.flights[1].flightMs,10258)
assert.equal(practice.flights.flatMap(f=>f.samples).length,43)
const rerun=ev('v3/duration').flights
assert.notEqual(digest(rerun[53].samples),digest(bad.original.samples))
assert.equal(rerun[67].angle,practice.flights[1].angle)
assert.equal(rerun[67].flightMs,practice.flights[1].flightMs)
assert.notEqual(digest(rerun[67].samples),digest(practice.flights[1].samples))
for (const [i,reload] of interventions.slice(1,3).entries()) {
  assert.equal(reload.afterRelease,ev(versions[i]+'/release').run.runId)
  assert.equal(reload.activeRun,handoffs[i+4].runId)
  const r=ev('runs/'+reload.activeRun)
  assert(Date.parse(r.startedAt)<Date.parse(reload.at)&&Date.parse(reload.at)<Date.parse(r.endedAt))
  assert(Date.parse(r.endedAt)<Date.parse(reload.resumedAt))
  assert(Date.parse(reload.resumedAt)<Date.parse(ev(versions[i+1]+'/build').capturedAt))
}
let previous, trialCount=0
for (const [i,v] of versions.entries()) {
  const build=ev(v+'/build'), receipt=ev(v+'/release')
  const reviews=['designer','gamer'].map(r=>ev(v+'/'+r))
  const campaign=files.includes('evidence/'+v+'/duration.json')?ev(v+'/duration'):null
  const packet={schema:1,build,concept,reviews,campaign,reach}
  assert.equal(digest(packet),receipt.packetSha256,'Different evidence for '+v)
  assert.equal(receipt.check.exitCode,1)
  assert.equal(receipt.run.state,'failed')
  assert.deepEqual(receipt.run.nodes.map(n=>[n.id,n.phase]),[['readout','passed'],['release','failed']])
  for(const n of receipt.run.nodes) unique(n.conversation)
  assert.equal(receipt.run.model,model)
  assert.equal(receipt.result.passed,false)
  assert(receipt.result.blocked.includes('reach'))
  assert.equal(receipt.result.checks.reach.passed,false)
  assert.equal(receipt.run.nodes[0].document.sha256,hash('evidence/'+v+'/readout.md'))
  assert(receipt.check.stdout.includes('HOLD · '+v+' · evidence '+receipt.packetSha256))
  assert.equal(build.name,v)
  assert.equal(build.laneId,board.id)
  assert.equal(build.ticketRunIds.length,4+i)
  assert.deepEqual(summary.builds[i].hold,receipt.result.blocked)
  assert.equal(summary.builds[i].sha256,build.sha256)
  assert.deepEqual(summary.builds[i].votes,Object.fromEntries(reviews.map(r=>[r.role,r.verdict])))
  assert.equal(summary.builds[i].packetSha256,receipt.packetSha256)
  assert.equal(summary.builds[i].run,receipt.run.runId)
  const allTrials=reviews.flatMap(r=>r.trials)
  assert.equal(summary.builds[i].trials,allTrials.length)
  assert.equal(summary.builds[i].blooms,allTrials.filter(t=>t.outcome==='bloom').length)
  assert.equal(summary.builds[i].bonusTaps,allTrials.filter(t=>t.controls.tapped).length)
  assert.equal(summary.builds[i].recoveryViews,allTrials.filter(t=>t.recovery).length)
  assert.equal(summary.builds[i].trustedEvents,allTrials.flatMap(t=>t.inputs).length)
  assert.equal(summary.builds[i].frames,reviews.length+allTrials.reduce((n,t)=>n+t.frames.length+Number(!!t.recovery),0))
  assert.equal(receipt.result.checks.concept.passed,true)
  assert.equal(receipt.result.checks.reviews.passed,reviews.every(r=>r.verdict==='approve'))
  assert.deepEqual(receipt.result.blocked,v===latest?['reach']:['reviews','duration','reach'])
  assert.equal(Boolean(campaign),v===latest)
  const decision=ev('decisions/'+v+(v===latest?'-hold':'-revise'))
  assert.equal(decision.name,v)
  assert.equal(decision.action,v===latest?'hold':'revise')
  assert(Date.parse(decision.at)>=Date.parse(receipt.run.endedAt))
  const src = v===latest?'game/':'evidence/'+v+'/source/'
  const moduleName=bytes(src+'index.html').includes('three.module.min.js')?'three.module.min.js':'three.module.js'
  const code=files.filter(f=>f.startsWith(src)&&!f.slice(src.length).includes('/')).map(f=>[f.slice(src.length),hash(f)])
  const assets=shared.map(([f,h])=>[f.slice(5).replace(/three\.module(\.min)?\.js$/,moduleName),h])
  const rows=[...code,...assets].sort(([a],[b])=>a.localeCompare(b,'en'))
  assert.equal(sha(rows.map(([f,h])=>f+'\0'+h+'\n').join('')),build.sha256,'Game bytes differ')
  const accepted=ev('board/'+board.tickets[3+i].key+'-accepted')
  for (const [j,id] of build.ticketRunIds.entries()) {
    const t=board.tickets[j], run=ev('runs/'+id), check=ev('checks/'+t.key)
    assert.equal(run.state,'passed')
    assert.equal(run.model,model)
    assert.equal(run.runtime,'codex-sdk')
    assert.equal(run.ticketId,t.id)
    assert.equal(run.ticket.status,'review')
    assert.deepEqual(run.ticket.deps,j?[board.tickets[j-1].id]:[])
    const handoff=handoffs[j]
    assert.equal(handoff.runId,id)
    const snapshot=Object.entries(handoff.fileHashes).sort(([a],[b])=>a.localeCompare(b,'en'))
    assert.equal(sha(snapshot.map(([f,h])=>f+'\0'+h+'\n').join('')),run.workspaceSha256)
    assert.equal(handoff.workspaceSha256,run.workspaceSha256)
    assert.equal(handoff.fileHashes['assets/pilot.png'],portrait)
    assert.equal(handoff.fileHashes['brief.md'],pitchHash)
    if (handoff.renderSha256) assert.equal(hash(handoff.key+'.jpg'),handoff.renderSha256)
    if (j===3+i) for (const [file,h] of code) assert.equal(handoff.fileHashes[file],h)
    assert.equal(check.runId,id)
    assert.equal(check.decision,'advance')
    assert.equal(check.workspaceSha256,run.workspaceSha256)
    assert(accepted.tickets.some(a=>a.id===t.id&&a.sdkRunId===id&&a.status==='done'))
    assert(Date.parse(run.startedAt)>Date.parse(concept.endedAt)&&Date.parse(run.endedAt)<=Date.parse(build.capturedAt))
  }
  if(previous){
    const change=ev('changes/revision-'+previous.build.name)
    assert.equal(change.id,board.tickets[3+i].id)
    assert.equal(change.basedOn,previous.build.sha256)
    assert.deepEqual(change.reviewIds,previous.reviews.map(r=>r.conversation))
    assert.deepEqual(build.ticketRunIds.slice(0,-1),previous.build.ticketRunIds)
    for (const r of previous.reviews) for (const fix of r.changes) assert(change.detail.includes(fix))
    assert.notEqual(previous.build.sha256,build.sha256)
  }
  assert.deepEqual(reviews.map(r=>r.role),['designer','gamer'])
  for (const r of reviews) {
    unique(r.session)
    unique(r.conversation)
    assert.equal(r.model,model)
    assert.equal(r.sha256,build.sha256)
    assert.equal(r.trials.length,4)
    assert.equal(r.verdict==='approve',r.changes.length===0)
    assert(Date.parse(r.startedAt)>=Date.parse(build.capturedAt)&&Date.parse(r.endedAt)<=Date.parse(receipt.run.startedAt))
    for (const t of r.trials) {
      unique(t.conversation)
      unique(t.steerConversation)
      trialCount++
      assert(t.inputs.every(e=>e.trusted===true))
      assert(t.inputs.some(e=>e.type==='keyup'&&e.key==='Space'))
      assert(t.frames.some(f=>f.phase==='flying'&&f.speed>0))
      assert.equal(t.frames.at(-1).phase,t.outcome)
      if(i>=2 && t.outcome==='miss') {
        assert.equal(t.recovery.phase,'aim')
        assert.equal(t.recovery.course,t.course)
        assert.equal(t.recovery.hop,t.hop)
        assert.equal(t.recovery.branch,t.frames[0].branch)
        assert.equal(hash('evidence/'+v+'/'+t.recovery.path),t.recovery.sha256)
      } else assert.equal(t.recovery,undefined)
    }
    for (const f of [r.title,...r.trials.flatMap(t=>t.frames)]) assert.equal(hash('evidence/'+v+'/'+f.path),f.sha256)
  }
  if (campaign) {
    assert.equal(campaign.sha256,build.sha256)
    assert.equal(campaign.method,'playwright-real-time')
    assert.equal(campaign.speed,1)
    assert.equal(campaign.controls.allTrusted,true)
    assert.equal(campaign.controls.launches,216)
    assert(campaign.browser.startsWith('Chromium '))
    assert(reviews.every(r=>Date.parse(r.endedAt)<=Date.parse(campaign.startedAt)))
    assert(Date.parse(campaign.endedAt)<=Date.parse(receipt.run.startedAt))
    assert.deepEqual(campaign.photos.map(p=>p.course),[0,6,12,18,24])
    for(const photo of campaign.photos)assert.equal(hash('evidence/'+v+'/'+photo.path),photo.sha256)
    assert.deepEqual(campaign.browserErrors,[])
    const buf=gunzipSync(bytes('evidence/'+v+'/controls.json.gz'),{maxOutputLength:8_000_000})
    assert.equal(sha(buf),campaign.controls.digest)
    const inputs=JSON.parse(buf)
    assert.equal(inputs.length,campaign.controls.events)
    assert.equal(inputs.filter(e=>e.key==='Space'&&e.type==='keyup').length,216)
    assert(inputs.every(e=>e.trusted===true))
    assert.equal(inputs.length%2,0)
    let entered=false, launchIndex=0, lastInput=0
    for (let k=0;k<inputs.length;k+=2) {
      const down=inputs[k], up=inputs[k+1]
      assert.equal(down.type,'keydown')
      assert.equal(up.type,'keyup')
      assert.equal(down.key,up.key)
      assert([down.ms,up.ms].every(Number.isSafeInteger)&&lastInput<=down.ms&&down.ms<=up.ms)
      lastInput=up.ms
      if(down.key==='Enter') {assert(!entered);entered=true;continue}
      assert(entered&&['ArrowLeft','ArrowRight','Space'].includes(down.key))
      if(down.key==='Space'){
        assert(up.ms-down.ms>=450)
        const launch=campaign.flights[launchIndex++]
        assert(Math.abs(up.ms-inputs[0].ms-launch.releaseMs)<=1650)
        entered=false
      }
    }
    assert(!entered&&launchIndex===216)
    const order=Array.from({length:180},(_,j)=>[j/6|0,j%6]).flatMap(([c,h])=>(c>=18&&c<24?[0,1]:[0]).map(b=>[c,h,b]))
    assert.deepEqual(campaign.flights.map(f=>[f.course,f.hop,f.branch]),order)
    const elapsed=Date.parse(campaign.endedAt)-Date.parse(campaign.startedAt)
    const paths=new Set()
    let credit=0, last=0, maxGap=0, count=0
    for (const f of campaign.flights) {
      assert(f.trustedLaunch&&f.pauses===0&&f.outcome==='bloom'&&f.releaseMs>=last)
      const span=f.finishMs-f.releaseMs
      assert(f.flightMs>0&&f.flightMs<=13010&&f.flightMs<=span+125)
      assert(f.samples.length>=6)
      assert.equal(f.garden,['Seedbeds','Twinfruit','Nectar Seas','Split Blooms','Starfall'][Math.floor(f.course/6)])
      assert.equal(f.shortcut,f.branch===1)
      assert(f.finishMs<=elapsed+100&&f.power===1&&Math.abs(f.angle)<=65)
      let previousMs=0
      for(const row of f.samples){
        assert(row.length===4&&row.every(Number.isFinite)&&row[0]>previousMs&&row[0]<=f.flightMs+1&&row[3]>=0)
        maxGap=Math.max(maxGap,row[0]-previousMs)
        previousMs=row[0]
        count++
      }
      maxGap=Math.max(maxGap,f.flightMs-previousMs)
      assert(maxGap<=1650&&f.samples.some(row=>Math.hypot(row[1],row[2])>5))
      paths.add(digest(f.samples))
      credit+=Math.floor(Math.min(f.flightMs,span))
      last=f.finishMs
    }
    assert.equal(paths.size,216)
    assert(credit<=elapsed+100&&credit>=1200000)
    assert.deepEqual(summary.campaign,{browser:campaign.browser,startedAt:campaign.startedAt,endedAt:campaign.endedAt,
      elapsedMs:elapsed,courses:30,gardens:5,deliveries:216,shortcuts:36,launches:216,trustedEvents:inputs.length,
      aimTaps:inputs.filter(e=>e.type==='keydown'&&e.key.startsWith('Arrow')).length,
      samples:count,maxGapMs:maxGap,browserErrors:0,pauses:0})
    assert.deepEqual(summary.final,{build:v,passed:false,blocked:['reach'],creditedMs:credit})
    assert.equal(summary.lastReleaseAt,receipt.run.endedAt)
    assert.equal(summary.elapsedToLastReleaseMs,Date.parse(receipt.run.endedAt)-Date.parse(summary.startedAt))
    assert.equal(credit,receipt.result.checks.duration.activeMs)
    assert.equal(receipt.result.checks.duration.passed,credit>=1200000)
    console.log(v,campaign.flights.length+' deliveries, '+credit+' credited ms, '+inputs.length+' trusted input events')
  }
  console.log(v,build.sha256,reviews.map(r=>r.role+' '+r.verdict).join(', '),'HOLD ('+receipt.result.blocked.join(', ')+')')
  previous=packet
}
const checks=json('supplemental.json')
for (const item of checks.frames) assert.equal(hash(item.path),item.sha256)
assert.equal(checks.frames.length,4)
for(const run of [checks.touch,checks.retry]) {
  assert.equal(run.sha256,summary.builds.at(-1).sha256)
  assert(Date.parse(run.startedAt)>Date.parse(summary.lastReleaseAt)&&Date.parse(run.endedAt)>Date.parse(run.startedAt))
}
const {touch,retry}=checks
assert.equal(touch.checks.length,7)
assert.equal(touch.bonus,50)
assert.deepEqual(touch.errors,[])
for(const actions of [touch.eventsBeforeReload,touch.eventsAfterReload]){
  assert(actions.length>=12&&actions.every(e=>e.trusted===true&&e.input==='touch'))
}
assert.deepEqual(retry.frames.map(f=>f.phase),['miss','aim','aim','bloom'])
assert(retry.frames.every(f=>f.course===0&&f.hop===1))
assert.deepEqual(retry.frames.map(f=>f.angle),[17,17,7,7])
assert.equal(retry.target,7)
assert(retry.persistedMs>=3200)
assert(retry.frames[1].notice.includes('7°')&&retry.frames[1].notice.includes('No jets'))
assert(retry.events.every(e=>e.trusted===true))
const presses=retry.events.filter(e=>e.type==='keydown').map(e=>e.key)
assert.deepEqual(presses.slice(-11),[...Array(10).fill('ArrowRight'),'Space'])
assert.equal(presses.filter(k=>k==='Space').length,3)
assert.equal(summary.model,model)
assert.equal(summary.execStarts,Object.values(summary.effortCounts).reduce((a,b)=>a+b,0))
assert.equal(summary.execStarts,Object.values(summary.sandboxCounts).reduce((a,b)=>a+b,0))
// Each reviewer session has its own identifier in addition to the SDK conversations.
assert.equal(summary.execStarts,threadIds.size-2*versions.length)
console.log(files.length+' files, '+board.tickets.length+' tickets, '+trialCount+' AI trials. Local records are consistent.')

// Replay is opt-in. The installed runner is already patched and this game includes the
// eight shared assets. Copy just the measured game, its evidence and validated runner code.
if (process.argv.length > 2) {
  assert(process.argv.length===3 && process.argv[2]==='--replay','Use node verify.mjs [--replay]')
  const lab=resolve(root,'../hyperplane')
  const pinned=JSON.parse(readFileSync(join(lab,'integrity.json')))
  const tmp=realpathSync(mkdtempSync(join(tmpdir(),'orchard-proof-')))
  try {
    for(const dir of ['game','evidence']) cpSync(join(root,dir),join(tmp,dir),{recursive:true})
    const runner=join(tmp,'runner')
    for (const [key,expected] of Object.entries(pinned)) {
      if (!/^(scripts\/[a-z-]+\.mjs|studio\/reach\.mjs|workflow\/reach\.json)$/.test(key)) continue
      assert.equal(sha(readFileSync(join(lab,key))),expected,key)
      mkdirSync(dirname(join(runner,key)),{recursive:true})
      copyFileSync(join(lab,key),join(runner,key))
    }
    const verifier=join(runner,'scripts/verify.mjs')
    const restricted=['--permission','--allow-fs-read='+tmp]
    const options={cwd:tmp,env:{LANG:'C.UTF-8'},stdio:'inherit',timeout:120_000}
    execFileSync(process.execPath,[...restricted,verifier,'--trust-game-code',tmp],options)
    // The following failures must stay reproducible and earn no campaign credit.
    copyFileSync(join(root,'diagnostics.json'),join(tmp,'diagnostics.json'))
    execFileSync(process.execPath,[...restricted,'--input-type=module','-e',`
      import assert from 'node:assert/strict'
      import {readFileSync} from 'node:fs'
      import {replayPhysics} from './runner/scripts/replay.mjs'
      import {gunzipSync} from 'node:zlib'
      import {makeLeg} from './game/courses.mjs'
      import {tapAim} from './game/physics.mjs'
      const d=JSON.parse(readFileSync('diagnostics.json'))
      const events=JSON.parse(gunzipSync(readFileSync('evidence/v3/controls.json.gz'),{maxOutputLength:8_000_000}))
      const {flights}=JSON.parse(readFileSync('evidence/v3/duration.json'))
      let index=0, angle, arrows=0
      for(const {type,key} of events) {
        if(type!=='keydown')continue
        const f=flights[index]
        if(key==='Enter')angle=makeLeg(f.course,f.hop,f.branch).startAngle
        else if(key==='Space'){
          assert.equal(angle,f.angle,'Launch angle differs from recorded arrow taps on delivery '+(index+1))
          index++
        } else {
          angle=tapAim(angle,key==='ArrowLeft'?1:-1)
          arrows++
        }
      }
      assert.equal(index,flights.length)
      console.log(arrows+' arrow taps reconstruct all '+index+' timed launch angles.')
      const v1='./evidence/v1/source'
      await assert.rejects(replayPhysics(v1,d.splitBefore.flights),e=>e.actual===10150&&e.expected===9683)
      assert.equal(await replayPhysics(v1,d.splitAfter.flights),42)
      const bad=d.discarded.original
      await assert.rejects(replayPhysics('./game',[bad]),/moved off the recorded trajectory at 67 ms/)
      assert.equal(await replayPhysics('./game',[d.overLimit.observed]),d.overLimit.observed.samples.length)
      assert.equal(await replayPhysics('./game',d.dial.flights),43)
      console.log('Reproduced both replay mismatches and the over-limit flight. Separate route and dial tests matched 42 and 43 samples.')
    `],options)
  } finally { rmSync(tmp,{recursive:true,force:true}) }
}
