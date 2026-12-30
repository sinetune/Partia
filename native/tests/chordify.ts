import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {unpack} from '../../src/dsp/file'
import {compareChord} from './chord'

// Use the same patch as the release example. The host sends eight distinct
// notes, so this also detects a snap scale that follows the played pitch.
const {patch}=unpack(readFileSync('docs/Chord Study.partia'))
const fx=patch.groups[0].grid!.nodes.find(n=>n.kind==='chord')!.fx
assert(fx?.kind==='chord')
assert.equal(fx.mode,'stack')
compareChord(patch,'chord-stack')
fx.mode='snap'
assert.equal(fx.tonic,0)
assert.deepEqual(fx.scale,[0,2,4,7,9])
compareChord(patch,'chord-snap')
