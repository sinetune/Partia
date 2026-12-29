import {waveMotion,cycleSaw} from '../../tests/wave-examples'
import {compareChord} from './chord'
compareChord(waveMotion(),'wavetable')
compareChord(cycleSaw(),'periodic',['vst3'])
