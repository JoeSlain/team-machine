import { $ } from 'bun'

if (process.platform === 'darwin') {
  const tap = Bun.file(new URL('../native/FluidSpeechHost/DictationAudio.swift', import.meta.url))
  const check = `
let stereo = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!
let mono = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1)!
let input = AVAudioPCMBuffer(pcmFormat: stereo, frameCapacity: 4800)!
input.frameLength = input.frameCapacity
for i in 0..<Int(input.frameLength) {
  input.floatChannelData![0][i] = 0
  input.floatChannelData![1][i] = sin(Float(i) * 0.05)
}
var peak: Float = 0
let tap = dictationTap(to: mono) { peak = $0.max() ?? 0 }
tap(input, AVAudioTime(sampleTime: 0, atRate: 48000))
if peak < 0.1 { print("lost the second microphone channel"); exit(1) }
`
  await $`swift - < ${new Blob([await tap.text(), check])}`
}
