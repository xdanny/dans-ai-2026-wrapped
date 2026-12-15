import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root, read, text, sha } from '../scripts/common.mjs'

const film = (path) => join(root, 'film', path)
const report = read(film('checks.json'))
test('the movie matches the decoded master and its captions cover the presentation', () => {
  const master = readFileSync(film('hyperplane.mp4'))
  assert.equal(sha(master), report.sha256)
  assert.equal(master.length, Number(report.format.size))
  assert.equal(report.videoFramesDecoded, 96 * 30)
  const duration = Number(report.format.duration)
  assert.equal(report.chapters.length, 11)
  let end = 0
  for (const chapter of report.chapters) {
    assert.equal(chapter.start, end)
    assert.ok(chapter.end > end)
    end = chapter.end
  }
  assert.equal(end, duration)
  const seconds = (stamp) => stamp.split(':').reduce((n, v) => n * 60 + Number(v), 0)
  const captions = text(film('hyperplane.vtt')).trim().split('\n\n')
  assert.equal(captions.shift(), 'WEBVTT')
  assert.equal(captions.length, report.captionCues)
  end = 0
  for (const cue of captions) {
    const [range, ...lines] = cue.split('\n')
    const [start, stop] = range.split(' --> ').map((s) => seconds(s.split(' ')[0]))
    assert.ok(start >= end && start - end < 0.1 && stop > start && lines.length)
    end = stop
  }
  assert.equal(end, duration)
})

test('frame-stepped film takes are separate from the real-time campaign', () => {
  const { takes } = read(film('takes.json'))
  const game = read(join(root, 'evidence/v3/build.json'))
  const campaign = read(join(root, 'evidence/v3/duration.json'))
  assert.equal(campaign.method, 'playwright-real-time')
  assert.equal(campaign.speed, 1)
  assert.equal(campaign.sha256, game.sha256)
  for (const take of takes) {
    assert.equal(take.sha256, game.sha256)
    assert.match(take.mode, /frame-stepped/)
    assert.ok(take.actions.length > 0)
    assert.ok(campaign.flights.some((f) => f.title === take.title && f.course + 1 === take.course))
  }
  const first = read(film('first-flight.json'))
  assert.ok(first.controls.every((event) => event.trusted === true))
})
